const SB = Deno.env.get('SUPABASE_URL')!
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const TOKEN = Deno.env.get('WORKER_TOKEN') ?? Deno.env.get('ASAAS_WEBHOOK_TOKEN') ?? ''
const ASAAS_KEY = Deno.env.get('ASAAS_API_KEY') ?? ''
const ASAAS = (Deno.env.get('ASAAS_BASE_URL') ?? 'https://api-sandbox.asaas.com/v3').replace(/\/+$/, '')
const LOTE = 20

const hService = {
  apikey: SERVICE,
  Authorization: `Bearer ${SERVICE}`,
  'Content-Type': 'application/json'
}

const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { 'Content-Type': 'application/json' } })

const igualConstante = (a: string, b: string) => {
  const x = new TextEncoder().encode(a)
  const y = new TextEncoder().encode(b)
  let dif = x.length ^ y.length
  const n = Math.max(x.length, y.length)
  for (let i = 0; i < n; i++) dif |= (x[i] ?? 0) ^ (y[i] ?? 0)
  return dif === 0
}

const rpc = async (nome: string, corpo: Record<string, unknown>) => {
  const r = await fetch(`${SB}/rest/v1/rpc/${nome}`, { method: 'POST', headers: hService, body: JSON.stringify(corpo) })
  return { ok: r.ok, status: r.status, texto: await r.text() }
}

const patch = (tabela: string, filtro: string, dados: Record<string, unknown>) =>
  fetch(`${SB}/rest/v1/${tabela}?${filtro}`, {
    method: 'PATCH',
    headers: { ...hService, Prefer: 'return=minimal' },
    body: JSON.stringify(dados)
  })

const erroAsaas = (corpo: unknown, padrao: string) => {
  if (corpo && typeof corpo === 'object') {
    const c = corpo as Record<string, unknown>
    const erros = Array.isArray(c.errors) ? c.errors : []
    const primeira = erros.find((e) => e && typeof e === 'object') as Record<string, unknown> | undefined
    if (primeira && typeof primeira.description === 'string') return primeira.description
    if (typeof c.message === 'string') return c.message
  }
  return padrao
}

type Saque = { id: string; amount: number; destination: string; status: string }

const transferir = async (saque: Saque) => {
  const r = await fetch(`${ASAAS}/transfers`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', access_token: ASAAS_KEY },
    body: JSON.stringify({
      value: Number(saque.amount) / 100,
      pixAddressKey: saque.destination,
      externalReference: saque.id
    })
  })
  const texto = await r.text()
  let corpo: unknown = null
  try {
    corpo = texto ? JSON.parse(texto) : null
  } catch {
    corpo = texto
  }
  return { ok: r.ok, status: r.status, corpo }
}

// fila real: queue_position preenchido e ainda nao pago; estado de pagamento: processing sem transfer
const pegarLote = async (): Promise<Saque[]> => {
  const filtro =
    'status=in.(pending,processing)&asaas_transfer_id=is.null&order=queue_position.asc.nullslast,requested_at.asc&limit=' +
    LOTE +
    '&select=id,amount,destination,status'
  const r = await fetch(`${SB}/rest/v1/withdrawals?${filtro}`, { headers: hService })
  if (!r.ok) throw new Error('falha ao listar saques: ' + (await r.text()).slice(0, 300))
  return await r.json()
}

const processar = async (saque: Saque) => {
  const anterior = saque.status
  const paraProcesso = await rpc('saque_marcar', { p_withdrawal_id: saque.id, p_status: 'processing' })
  if (!paraProcesso.ok) return { id: saque.id, erro: 'nao entrou em processing: ' + paraProcesso.texto.slice(0, 200) }

  const t = await transferir(saque)
  const transferId = t.corpo && typeof t.corpo === 'object' ? String((t.corpo as Record<string, unknown>).id ?? '') : ''
  if (t.ok && transferId) {
    await patch('withdrawals', `id=eq.${saque.id}`, { asaas_transfer_id: transferId })
    const pago = await rpc('saque_marcar', { p_withdrawal_id: saque.id, p_status: 'paid', p_transfer_id: transferId })
    if (!pago.ok) return { id: saque.id, erro: 'transfer criada mas marcacao falhou: ' + pago.texto.slice(0, 200) }
    return { id: saque.id, ok: true, transfer: transferId }
  }

  // falha: devolve ao estado anterior e registra
  const motivo = erroAsaas(t.corpo, `transfer status ${t.status}`)
  const volta = await rpc('saque_marcar', {
    p_withdrawal_id: saque.id,
    p_status: anterior,
    p_transfer_id: transferId || null
  })
  if (transferId) await patch('withdrawals', `id=eq.${saque.id}`, { asaas_transfer_id: transferId })
  return { id: saque.id, erro: motivo, volta: volta.ok ? 'ok' : volta.texto.slice(0, 200) }
}

Deno.serve(async (req) => {
  if (req.method !== 'POST' && req.method !== 'GET') return json({ erro: 'metodo' }, 405)

  if (!TOKEN) return json({ erro: 'token do worker nao configurado' }, 500)
  const recebido = req.headers.get('x-worker-token') ?? req.headers.get('asaas-access-token') ?? ''
  if (!igualConstante(recebido, TOKEN)) return json({ erro: 'token invalido' }, 401)

  if (!ASAAS_KEY) return json({ erro: 'ASAAS_API_KEY nao configurada' }, 500)

  const saques = await pegarLote()
  const resultados = []
  for (const s of saques) resultados.push(await processar(s))

  const pagos = resultados.filter((r) => r.ok).length
  const falhos = resultados.length - pagos
  return json({ lidos: saques.length, pagos, falhos, resultados })
})
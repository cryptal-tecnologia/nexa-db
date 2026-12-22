const SB = Deno.env.get('SUPABASE_URL')!
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const ASAAS_KEY = Deno.env.get('ASAAS_API_KEY') ?? ''
const ASAAS = (Deno.env.get('ASAAS_BASE_URL') ?? 'https://api-sandbox.asaas.com/v3').replace(/\/+$/, '')

const ORIGEM_PAGES = 'https://cryptal-tecnologia.github.io'

const origemPermitida = (origem: string) => {
  let url: URL
  try {
    url = new URL(origem)
  } catch {
    return false
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false
  const host = url.hostname.toLowerCase()
  if (host.endsWith('.github.io')) return true
  return host === 'localhost' || host === '127.0.0.1'
}

const corsDe = (req: Request) => {
  const origem = req.headers.get('Origin') ?? ''
  return {
    'Access-Control-Allow-Origin': origemPermitida(origem) ? origem : ORIGEM_PAGES,
    'Access-Control-Allow-Headers': 'authorization, content-type, apikey',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    Vary: 'Origin'
  }
}

const hService = {
  apikey: SERVICE,
  Authorization: `Bearer ${SERVICE}`,
  'Content-Type': 'application/json'
}

const normalizaCpf = (v: string) => String(v ?? '').replace(/\D/g, '')

const dia = () => new Date().toISOString().slice(0, 10)

type ErroAsaas = { status: number; texto: string }

const asaas = async (caminho: string, init: RequestInit) => {
  const r = await fetch(`${ASAAS}${caminho}`, {
    ...init,
    headers: { 'Content-Type': 'application/json', access_token: ASAAS_KEY, ...(init.headers ?? {}) }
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

const mensagemAsaas = (corpo: unknown, padrao: string) => {
  if (corpo && typeof corpo === 'object') {
    const c = corpo as Record<string, unknown>
    const erros = Array.isArray(c.errors) ? c.errors : []
    const primeira = erros.find((e) => e && typeof e === 'object') as Record<string, unknown> | undefined
    if (primeira && typeof primeira.description === 'string') return primeira.description
    if (typeof c.message === 'string') return c.message
  }
  return padrao
}

const expiraPadrao = async (): Promise<string> => {
  const r = await fetch(`${SB}/rest/v1/settings?key=eq.asaas_pix_expira_min&select=value`, { headers: hService })
  let minutos = 30
  if (r.ok) {
    const linhas = await r.json().catch(() => [])
    const valor = Number(Array.isArray(linhas) && linhas[0] ? linhas[0].value : 0)
    if (Number.isFinite(valor) && valor > 0) minutos = valor
  }
  return new Date(Date.now() + minutos * 60000).toISOString()
}

Deno.serve(async (req) => {
  const cors = corsDe(req)
  const json = (b: unknown, s = 200) =>
    new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } })

  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ error: 'metodo' }, 405)

  if (!ASAAS_KEY) return json({ error: 'ASAAS_API_KEY nao configurada' }, 500)

  const auth = req.headers.get('Authorization') ?? ''
  if (!auth.startsWith('Bearer ')) return json({ error: 'sem sessao' }, 401)

  const hUser = { apikey: SERVICE, Authorization: auth }

  const ru = await fetch(`${SB}/auth/v1/user`, { headers: hUser })
  if (!ru.ok) return json({ error: 'sessao invalida' }, 401)
  const usuario = await ru.json()
  const uid = String(usuario?.id ?? '')
  if (!uid) return json({ error: 'sessao invalida' }, 401)

  const corpo = await req.json().catch(() => ({}))
  const depositId = String(corpo.deposit_id ?? '').trim()
  if (!/^[0-9a-f-]{36}$/i.test(depositId)) return json({ error: 'deposit_id invalido' }, 400)

  const rd = await fetch(
    `${SB}/rest/v1/deposits?id=eq.${encodeURIComponent(depositId)}&select=id,user_id,amount,status,asaas_payment_id`,
    { headers: hUser }
  )
  if (!rd.ok) return json({ error: 'falha ao consultar deposito' }, 502)
  const deposito = (await rd.json())[0]
  if (!deposito) return json({ error: 'deposito inexistente' }, 404)
  if (deposito.user_id !== uid) return json({ error: 'deposito de outro usuario' }, 403)
  if (deposito.status !== 'pending') return json({ error: 'deposito nao esta pendente' }, 409)

  const amount = Number(deposito.amount)
  if (!Number.isFinite(amount) || amount < 20000) return json({ error: 'minimo de 20000 centavos' }, 400)

  const reaproveita = async (idPagamento: string) => {
    const r = await asaas(`/payments/${encodeURIComponent(idPagamento)}/pixQrCode`, { method: 'GET' })
    if (!r.ok || !r.corpo || typeof r.corpo !== 'object') return null
    const q = r.corpo as Record<string, unknown>
    const p = typeof q.payload === 'string' ? q.payload : ''
    if (!p) return null
    return {
      payload: p,
      ...(typeof q.encodedImage === 'string' && q.encodedImage ? { qr: 'data:image/png;base64,' + q.encodedImage } : {}),
      expira:
        typeof q.expirationDate === 'string' && q.expirationDate
          ? new Date(q.expirationDate).toISOString()
          : await expiraPadrao()
    }
  }

  // reaproveita cobranca ja criada: retentativa nao pode gerar segunda cobranca do mesmo deposito
  const jaCobrado = String(deposito.asaas_payment_id ?? '')
  if (jaCobrado) {
    const pronto = await reaproveita(jaCobrado)
    if (pronto) return json(pronto)
  }

  const ru2 = await fetch(`${SB}/rest/v1/users?id=eq.${encodeURIComponent(uid)}&select=nome,cpf,asaas_customer_id`, {
    headers: hUser
  })
  if (!ru2.ok) return json({ error: 'falha ao ler perfil' }, 502)
  const perfil = (await ru2.json())[0] ?? {}
  const cpf = normalizaCpf(corpo.cpf ?? perfil.cpf ?? '')
  if (cpf.length !== 11) return json({ error: 'CPF obrigatorio com 11 digitos' }, 400)

  let customer = perfil.asaas_customer_id ? String(perfil.asaas_customer_id) : ''

  if (!customer) {
    const rc = await asaas('/customers', {
      method: 'POST',
      body: JSON.stringify({
        name: String(perfil.nome ?? usuario?.email ?? 'Cliente CRYPTAL').trim() || 'Cliente CRYPTAL',
        cpfCnpj: cpf
      })
    })
    if (!rc.ok || !rc.corpo || typeof rc.corpo !== 'object' || !('id' in (rc.corpo as object))) {
      return json({ error: mensagemAsaas(rc.corpo, 'falha ao criar cliente no Asaas') }, rc.status || 502)
    }
    customer = String((rc.corpo as Record<string, unknown>).id)

    const rp = await fetch(`${SB}/rest/v1/users?id=eq.${encodeURIComponent(uid)}`, {
      method: 'PATCH',
      headers: { ...hService, Prefer: 'return=minimal' },
      body: JSON.stringify({ asaas_customer_id: customer })
    })
    if (!rp.ok) return json({ error: 'falha ao gravar asaas_customer_id' }, 502)
  }

  const rpay = await asaas('/payments', {
    method: 'POST',
    body: JSON.stringify({
      customer,
      billingType: 'PIX',
      value: amount / 100,
      dueDate: dia(),
      externalReference: depositId
    })
  })
  if (!rpay.ok || !rpay.corpo || typeof rpay.corpo !== 'object' || !('id' in (rpay.corpo as object))) {
    return json({ error: mensagemAsaas(rpay.corpo, 'falha ao criar cobranca no Asaas') }, rpay.status || 502)
  }
  const paymentId = String((rpay.corpo as Record<string, unknown>).id)

  const rg = await fetch(`${SB}/rest/v1/deposits?id=eq.${encodeURIComponent(depositId)}`, {
    method: 'PATCH',
    headers: { ...hService, Prefer: 'return=minimal' },
    body: JSON.stringify({ asaas_payment_id: paymentId, origem: 'pix' })
  })
  if (!rg.ok) return json({ error: 'falha ao gravar asaas_payment_id' }, 502)

  const rq = await asaas(`/payments/${encodeURIComponent(paymentId)}/pixQrCode`, { method: 'GET' })
  if (!rq.ok || !rq.corpo || typeof rq.corpo !== 'object') {
    return json({ error: mensagemAsaas(rq.corpo, 'falha ao obter QR PIX') }, rq.status || 502)
  }
  const qr = rq.corpo as Record<string, unknown>
  const payload = typeof qr.payload === 'string' ? qr.payload : ''
  if (!payload) return json({ error: 'Asaas nao devolveu payload PIX' }, 502)

  const imagem = typeof qr.encodedImage === 'string' ? qr.encodedImage : ''
  const expira =
    typeof qr.expirationDate === 'string' && qr.expirationDate
      ? new Date(qr.expirationDate).toISOString()
      : await expiraPadrao()

  return json({
    payload,
    ...(imagem ? { qr: 'data:image/png;base64,' + imagem } : {}),
    expira
  })
})

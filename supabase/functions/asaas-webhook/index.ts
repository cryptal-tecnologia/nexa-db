const SB = Deno.env.get('SUPABASE_URL')!
const SERVICE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const TOKEN = Deno.env.get('ASAAS_WEBHOOK_TOKEN') ?? ''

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
  const r = await fetch(`${SB}/rest/v1/rpc/${nome}`, {
    method: 'POST',
    headers: hService,
    body: JSON.stringify(corpo)
  })
  return { ok: r.ok, status: r.status, texto: await r.text() }
}

const patch = (tabela: string, filtro: string, dados: Record<string, unknown>) =>
  fetch(`${SB}/rest/v1/${tabela}?${filtro}`, {
    method: 'PATCH',
    headers: { ...hService, Prefer: 'return=minimal' },
    body: JSON.stringify(dados)
  })

const erroAsaasText = async (r: Response) => {
  const t = await r.text()
  return `Asaas ${r.status}: ${t.slice(0, 400)}`
}

const eventosConfirmam = new Set(['PAYMENT_RECEIVED', 'PAYMENT_CONFIRMED'])
const eventosFalham = new Set(['PAYMENT_OVERDUE', 'PAYMENT_DELETED', 'PAYMENT_DECLINED'])

Deno.serve(async (req) => {
  if (req.method !== 'POST') return json({ erro: 'metodo' }, 405)

  if (!TOKEN) return json({ erro: 'ASAAS_WEBHOOK_TOKEN nao configurado' }, 500)
  const recebido = req.headers.get('asaas-access-token') ?? ''
  if (!igualConstante(recebido, TOKEN)) return json({ erro: 'token invalido' }, 401)

  const bruto = await req.text()
  let evento: Record<string, unknown>
  try {
    evento = JSON.parse(bruto)
  } catch {
    return json({ erro: 'json invalido' }, 400)
  }

  const eventId = String(evento.id ?? '')
  const eventType = String(evento.event ?? '')
  const pagamento = (evento.payment ?? {}) as Record<string, unknown>
  if (!eventId) return json({ erro: 'evento sem id' }, 400)

  // resolve o deposito: payment.id primeiro, externalReference como fallback
  let depositId: string | null = null
  const paymentId = pagamento.id ? String(pagamento.id) : ''
  const referencia = pagamento.externalReference ? String(pagamento.externalReference) : ''

  const buscaDeposito = async (filtro: string) => {
    const r = await fetch(`${SB}/rest/v1/deposits?${filtro}&select=id&limit=1`, { headers: hService })
    if (!r.ok) return null
    const linha = (await r.json())[0]
    return linha ? String(linha.id) : null
  }

  if (paymentId) depositId = await buscaDeposito(`asaas_payment_id=eq.${encodeURIComponent(paymentId)}`)
  if (!depositId && referencia && /^[0-9a-f-]{36}$/i.test(referencia)) {
    depositId = await buscaDeposito(`id=eq.${encodeURIComponent(referencia)}`)
  }

  const registro = await rpc('webhook_registrar', {
    p_event_id: eventId,
    p_event_type: eventType,
    p_deposit_id: depositId,
    p_payload: evento
  })
  if (!registro.ok) {
    console.error('webhook_registrar falhou', registro.status, registro.texto)
    return json({ erro: 'falha ao registrar evento' }, 500)
  }

  // repetido: o Asaas pode reenviar; nada a fazer
  if (registro.texto.trim() === 'false') {
    return json({ ok: true, duplicado: true })
  }

  if (!depositId) {
    await patch('webhook_events', `event_id=eq.${encodeURIComponent(eventId)}`, {
      erro: 'deposito nao encontrado no evento',
      processado_em: new Date().toISOString()
    })
    return json({ ok: true, ignorado: 'deposito nao encontrado' })
  }

  let resultado: { ok: boolean; status: number; texto: string }
  try {
    if (eventosConfirmam.has(eventType)) {
      resultado = await rpc('deposito_confirmar', { p_deposit_id: depositId, p_asaas_payment_id: paymentId || null })
    } else if (eventType === 'PAYMENT_REFUNDED') {
      resultado = await rpc('deposito_estornar', { p_deposit_id: depositId })
    } else if (eventosFalham.has(eventType)) {
      resultado = await rpc('deposito_falhar', { p_deposit_id: depositId })
    } else {
      await patch('webhook_events', `event_id=eq.${encodeURIComponent(eventId)}`, {
        processado_em: new Date().toISOString()
      })
      return json({ ok: true, ignorado: eventType })
    }
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e)
    await patch('webhook_events', `event_id=eq.${encodeURIComponent(eventId)}`, { erro: msg })
    return json({ ok: false, erro: msg }, 500)
  }

  if (!resultado.ok) {
    await patch('webhook_events', `event_id=eq.${encodeURIComponent(eventId)}`, {
      erro: await erroAsaasText(new Response(resultado.texto, { status: resultado.status }))
    })
    return json({ ok: false, erro: `rpc ${resultado.status}` }, 500)
  }

  await patch('webhook_events', `event_id=eq.${encodeURIComponent(eventId)}`, {
    processado_em: new Date().toISOString(),
    deposit_id: depositId
  })

  return json({ ok: true, status: resultado.texto.trim() })
})
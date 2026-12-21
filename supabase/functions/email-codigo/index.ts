const SB = Deno.env.get('SUPABASE_URL')!
const KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!
const RESEND = Deno.env.get('RESEND_API_KEY') ?? ''
const FROM = Deno.env.get('RESEND_FROM') ?? 'onboarding@resend.dev'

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

const gerarCodigo = () => {
  const limite = 1000000
  const teto = Math.floor(0x100000000 / limite) * limite
  const buf = new Uint32Array(1)
  let n: number
  do {
    crypto.getRandomValues(buf)
    n = buf[0]
  } while (n >= teto)
  return String(n % limite).padStart(6, '0')
}

Deno.serve(async (req) => {
  const cors = corsDe(req)
  const json = (b: unknown, s = 200) =>
    new Response(JSON.stringify(b), { status: s, headers: { ...cors, 'Content-Type': 'application/json' } })

  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json({ erro: 'metodo' }, 405)

  const auth = req.headers.get('Authorization') ?? ''
  if (!auth.startsWith('Bearer ')) return json({ erro: 'sem sessao' }, 401)

  const ru = await fetch(`${SB}/auth/v1/user`, { headers: { Authorization: auth, apikey: KEY } })
  if (!ru.ok) return json({ erro: 'sessao invalida' }, 401)
  const user = await ru.json()

  const corpo = await req.json().catch(() => ({}))
  const email = String(corpo.novo_email ?? '').trim().toLowerCase()
  const codigo = corpo.codigo ? String(corpo.codigo).trim() : ''
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ erro: 'e-mail invalido' }, 400)
  if (email === String(user.email ?? '').toLowerCase()) return json({ erro: 'e o mesmo e-mail' }, 400)

  const h = { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' }

  if (!codigo) {
    const c = gerarCodigo()
    await fetch(`${SB}/rest/v1/email_codigos?user_id=eq.${user.id}&usado=eq.false`, { method: 'PATCH', headers: h, body: JSON.stringify({ usado: true }) })
    const r = await fetch(`${SB}/rest/v1/email_codigos`, {
      method: 'POST', headers: h,
      body: JSON.stringify({ user_id: user.id, email_novo: email, codigo: c, expira_em: new Date(Date.now() + 15 * 60000).toISOString() })
    })
    if (!r.ok) return json({ erro: 'falha ao registrar codigo' }, 500)
    const env = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${RESEND}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: `CRYPTAL <${FROM}>`,
        to: [email],
        subject: 'Codigo de confirmacao CRYPTAL',
        html: `<div style="font-family:Arial,sans-serif"><p>Seu codigo para confirmar o novo e-mail na CRYPTAL:</p><p style="font-size:30px;letter-spacing:8px;font-weight:bold">${c}</p><p>Vale por 15 minutos.</p></div>`
      })
    })
    if (!env.ok) return json({ erro: 'falha no envio', detalhe: await env.text() }, 502)
    return json({ ok: true })
  }

  const rc = await fetch(`${SB}/rest/v1/email_codigos?user_id=eq.${user.id}&email_novo=eq.${encodeURIComponent(email)}&usado=eq.false&select=id,codigo,expira_em,tentativas&order=created_at.desc&limit=1`, { headers: h })
  const reg = (await rc.json())[0]
  if (!reg) return json({ erro: 'codigo nao encontrado' }, 400)
  if (reg.tentativas >= 5) return json({ erro: 'codigo bloqueado por tentativas' }, 400)
  if (new Date(reg.expira_em) < new Date()) return json({ erro: 'codigo expirado' }, 400)
  if (codigo !== reg.codigo) {
    await fetch(`${SB}/rest/v1/email_codigos?id=eq.${reg.id}`, { method: 'PATCH', headers: h, body: JSON.stringify({ tentativas: reg.tentativas + 1 }) })
    return json({ erro: 'codigo incorreto' }, 400)
  }

  const upd = await fetch(`${SB}/auth/v1/admin/users/${user.id}`, { method: 'PUT', headers: h, body: JSON.stringify({ email, email_confirm: true }) })
  if (!upd.ok) return json({ erro: 'falha ao trocar no login', detalhe: await upd.text() }, 502)

  const pr = await fetch(`${SB}/rest/v1/users?id=eq.${user.id}`, { method: 'PATCH', headers: h, body: JSON.stringify({ email }) })
  if (!pr.ok) return json({ erro: 'falha ao atualizar perfil' }, 502)
  const cons = await fetch(`${SB}/rest/v1/email_codigos?id=eq.${reg.id}`, { method: 'PATCH', headers: h, body: JSON.stringify({ usado: true }) })
  if (!cons.ok) return json({ erro: 'falha ao consumir codigo' }, 500)
  return json({ ok: true })
})
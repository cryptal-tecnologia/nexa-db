require('dotenv').config({quiet:true, path: require('path').join(__dirname,'..','.env')});
const assert = require('assert/strict');
const { Client } = require('pg');
const crypto = require('crypto');

const SEM_PRIVILEGIO = '42501';
const TRANSICAO_INDEVIDA = '23514';
const ids = [];
const falhas = [];
let c;

function check(nome, obtido, esperado) {
  const ok = String(obtido) === String(esperado);
  console.log((ok ? 'OK   ' : 'FALHA') + ' ' + nome + ' obtido=' + obtido + ' esperado=' + esperado);
  if (!ok) falhas.push(nome);
}

// mesmo algoritmo de public.cpf_valido()
function cpfValido() {
  for (;;) {
    const b = [];
    for (let i = 0; i < 9; i++) b.push(Math.floor(Math.random() * 10));
    if (new Set(b).size === 1) continue;
    const dv = (a) => {
      let s = 0;
      for (let i = 0; i < a.length; i++) s += a[i] * (a.length + 1 - i);
      const r = s % 11;
      return r < 2 ? 0 : 11 - r;
    };
    b.push(dv(b));
    b.push(dv(b));
    return b.join('');
  }
}

const saldo = async (id) => {
  const r = await c.query('select saldo_disponivel, saldo_travado from wallets where user_id = $1', [id]);
  return { disp: Number(r.rows[0].saldo_disponivel), trav: Number(r.rows[0].saldo_travado) };
};

// devolve SQLSTATE ('ok' quando passa) e desfaz a tentativa
const tenta = async (q, p) => {
  await c.query('savepoint s');
  try {
    const r = await c.query(q, p || []);
    await c.query('release s');
    return { code: 'ok', rows: r.rows };
  } catch (e) {
    await c.query('rollback to s');
    return { code: e.code, rows: [] };
  }
};

(async () => {
  c = new Client({
    host: process.env.PGHOST, port: process.env.PGPORT, database: process.env.PGDATABASE,
    user: process.env.PGUSER, password: process.env.PGPASSWORD, ssl: require('../scripts/db-config').ssl
  });
  await c.connect();
  await c.query('begin');

  const id = crypto.randomUUID();
  ids.push(id);
  await c.query(
    "insert into auth.users (id, email, raw_user_meta_data, aud, role) values ($1,$2,$3,$4,$5)",
    [id, 'teste-asaas.' + id.slice(0, 8) + '@nexa.local', JSON.stringify({ cpf: cpfValido() }), 'authenticated', 'authenticated']
  );

  const conta = (await c.query('select cpf from public.users where id = $1', [id])).rows[0];
  assert.ok(conta && /^[0-9]{11}$/.test(conta.cpf), 'perfil deve nascer com o CPF informado');

  // ---------- webhook_registrar ----------
  const evento = 'evt_' + crypto.randomUUID();
  const ins1 = await c.query('select public.webhook_registrar($1,$2,null,$3) as r', [
    evento, 'PAYMENT_RECEIVED', JSON.stringify({ id: evento })
  ]);
  check('primeiro registro devolve true', ins1.rows[0].r, true);

  const ins2 = await c.query('select public.webhook_registrar($1,$2,null,$3) as r', [
    evento, 'PAYMENT_RECEIVED', JSON.stringify({ id: evento })
  ]);
  check('registro repetido devolve false', ins2.rows[0].r, false);

  const guardados = await c.query('select count(*)::int as n from webhook_events where event_id = $1', [evento]);
  check('evento fica gravado uma unica vez', guardados.rows[0].n, 1);

  // ---------- deposito_confirmar ----------
  const dep = (await c.query(
    "insert into deposits (user_id, amount, method, status) values ($1, 20000, 'pix', 'pending') returning id",
    [id]
  )).rows[0].id;

  const antes = await saldo(id);
  const r1 = await c.query('select public.deposito_confirmar($1,$2) as r', [dep, 'pay_asaas_1']);
  check('confirmar aceita pending', r1.rows[0].r, 'confirmed');

  const depois = await saldo(id);
  check('credito entra uma vez', depois.disp - antes.disp, 20000);
  check('bonus do primeiro deposito entra uma vez', depois.trav - antes.trav, 1000);

  const r2 = await c.query('select public.deposito_confirmar($1,$2) as r', [dep, 'pay_asaas_1']);
  check('segunda confirmacao devolve o status atual', r2.rows[0].r, 'confirmed');

  const repetido = await saldo(id);
  check('segunda confirmacao nao duplica credito', repetido.disp, depois.disp);
  check('segunda confirmacao nao duplica bonus', repetido.trav, depois.trav);

  const bonus = await c.query('select count(*)::int as n from bonuses where deposit_id = $1', [dep]);
  check('um unico bonus gravado', bonus.rows[0].n, 1);

  const pag = await c.query('select status, asaas_payment_id from deposits where id = $1', [dep]);
  check('payment id gravado', pag.rows[0].asaas_payment_id, 'pay_asaas_1');
  check('deposito fica confirmed', pag.rows[0].status, 'confirmed');

  // ---------- deposito_falhar ----------
  const dep2 = (await c.query(
    "insert into deposits (user_id, amount, method, status) values ($1, 30000, 'pix', 'pending') returning id",
    [id]
  )).rows[0].id;
  const f1 = await c.query('select public.deposito_falhar($1) as r', [dep2]);
  check('falhar aceita pending', f1.rows[0].r, 'failed');
  const f2 = await c.query('select public.deposito_falhar($1) as r', [dep2]);
  check('falhar repetido devolve failed', f2.rows[0].r, 'failed');
  check('falha nao credita', (await saldo(id)).disp, depois.disp);

  const dep3 = (await c.query(
    "insert into deposits (user_id, amount, method, status) values ($1, 40000, 'pix', 'pending') returning id",
    [id]
  )).rows[0].id;
  await c.query('select public.deposito_confirmar($1,null)', [dep3]);
  check('falhar nao rebaixa confirmed', (await c.query('select public.deposito_falhar($1) as r', [dep3])).rows[0].r, 'confirmed');

  // ---------- saque_marcar contra o dominio real ----------
  await c.query('update wallets set saldo_disponivel = 200000 where user_id = $1', [id]);
  const saq = (await c.query(
    "insert into withdrawals (user_id, amount, method, destination) values ($1, 20000, 'pix', 'x@y.pt') returning id",
    [id]
  )).rows[0].id;

  const pulo = await tenta('select public.saque_marcar($1,$2)', [saq, 'paid']);
  check('pending nao pula para paid', pulo.code, TRANSICAO_INDEVIDA);
  check('processing marcado', (await c.query('select public.saque_marcar($1,$2)', [saq, 'processing'])).rows[0].saque_marcar, 'processing');
  check('paid com transfer', (await c.query('select public.saque_marcar($1,$2,$3)', [saq, 'paid', 'tr_1'])).rows[0].saque_marcar, 'paid');

  const pago = (await c.query('select paid_at, asaas_transfer_id from withdrawals where id = $1', [saq])).rows[0];
  assert.ok(pago.paid_at, 'paid_at deve ser preenchido');
  check('transfer id gravado', pago.asaas_transfer_id, 'tr_1');

  // ---------- authenticated nao executa as RPCs ----------
  await c.query('set local role authenticated');
  await c.query(`set local request.jwt.claims = '{"sub":"${id}","role":"authenticated"}'`);
  const barrado = await tenta('select public.deposito_confirmar($1,null)', [dep]);
  check('authenticated barrado em deposito_confirmar', barrado.code, SEM_PRIVILEGIO);
  const barrado2 = await tenta('select public.webhook_registrar($1,$2,null,$3)', [evento + '_x', 'PAYMENT_RECEIVED', '{}']);
  check('authenticated barrado em webhook_registrar', barrado2.code, SEM_PRIVILEGIO);
  await c.query('reset role');

  await c.query("delete from webhook_events where event_id like 'evt_%' and deposit_id is null");
  await c.query('delete from auth.users where id = any($1)', [ids]);
  const restam = await c.query('select count(*)::int as n from public.users where id = any($1)', [ids]);
  check('limpeza remove contas', restam.rows[0].n, 0);

  await c.query('commit');
  await c.end();
  console.log(falhas.length === 0 ? 'RESULTADO: TUDO PASSOU' : 'RESULTADO: ' + falhas.length + ' FALHAS');
  process.exit(falhas.length === 0 ? 0 : 1);
})().catch(async (e) => {
  console.error('ERRO:', e.message);
  try { if (ids.length) await c.query('delete from auth.users where id = any($1)', [ids]); } catch (_) {}
  try { await c.end(); } catch (_) {}
  process.exit(1);
});

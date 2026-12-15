require('dotenv').config({quiet:true, path: require('path').join(__dirname,'..','.env')});
const { Client } = require('pg');
const crypto = require('crypto');

const ids = [];
const falhas = [];
let c;

function check(nome, obtido, esperado) {
  const ok = String(obtido) === String(esperado);
  console.log((ok ? 'OK   ' : 'FALHA') + ' ' + nome + ' obtido=' + obtido + ' esperado=' + esperado);
  if (!ok) falhas.push(nome);
}

async function criar(n, codigo) {
  const id = crypto.randomUUID();
  ids.push(id);
  const meta = { cpf: String(10000000000 + n) };
  if (codigo) meta.codigo_indicacao = codigo;
  await c.query(
    'insert into auth.users (id, email, raw_user_meta_data, aud, role) values ($1,$2,$3,$4,$5)',
    [id, 'teste' + n + '@nexa.local', JSON.stringify(meta), 'authenticated', 'authenticated']
  );
  const r = await c.query('select ref_code from public.users where id = $1', [id]);
  return { id, ref: r.rows[0].ref_code };
}

async function saldos(id) {
  const r = await c.query('select saldo_disponivel, saldo_travado from wallets where user_id = $1', [id]);
  return r.rows[0];
}

(async () => {
  c = new Client({
    host: process.env.PGHOST, port: process.env.PGPORT, database: process.env.PGDATABASE,
    user: process.env.PGUSER, password: process.env.PGPASSWORD, ssl: require('../scripts/db-config').ssl
  });
  await c.connect();

  const A = await criar(1);
  const B = await criar(2, A.ref);
  const C = await criar(3, B.ref);
  const D = await criar(4, C.ref);

  const dep = await c.query(
    "insert into deposits (user_id, amount, method, status) values ($1, 20000, 'pix', 'pending') returning id",
    [D.id]
  );
  const depId = dep.rows[0].id;

  await c.query("update deposits set status = 'confirmed' where id = $1", [depId]);

  const rf = await c.query('select level, referrer_id, amount from referrals where deposit_id = $1 order by level', [depId]);
  console.log('REFERRALS:', JSON.stringify(rf.rows));

  const sA = await saldos(A.id);
  const sB = await saldos(B.id);
  const sC = await saldos(C.id);
  const sD = await saldos(D.id);
  console.log('SALDOS:', JSON.stringify({ A: sA, B: sB, C: sC, D: sD }));

  check('N1 credita 1600', sC.saldo_disponivel, 1600);
  check('N2 credita 1000', sB.saldo_disponivel, 1000);
  check('N3 credita 400', sA.saldo_disponivel, 400);
  check('bonus 5% travado em D', sD.saldo_travado, 1000);
  check('deposito credita 20000 em D', sD.saldo_disponivel, 20000);
  check('tres referrals gravadas', rf.rows.length, 3);

  await c.query("update deposits set status = 'refunded' where id = $1", [depId]);

  const sA2 = await saldos(A.id);
  const sB2 = await saldos(B.id);
  const sC2 = await saldos(C.id);
  const rf2 = await c.query('select count(*)::int as n from referrals where deposit_id = $1', [depId]);

  check('estorno zera comissao N3', sA2.saldo_disponivel, 0);
  check('estorno zera comissao N2', sB2.saldo_disponivel, 0);
  check('estorno zera comissao N1', sC2.saldo_disponivel, 0);
  check('estorno apaga referrals', rf2.rows[0].n, 0);

  await c.query('delete from auth.users where id = any($1)', [ids]);
  const restam = await c.query('select count(*)::int as n from public.users where id = any($1)', [ids]);
  check('limpeza remove contas', restam.rows[0].n, 0);

  await c.end();
  console.log(falhas.length === 0 ? 'RESULTADO: TUDO PASSOU' : 'RESULTADO: ' + falhas.length + ' FALHAS');
  process.exit(falhas.length === 0 ? 0 : 1);
})().catch(async (e) => {
  console.error('ERRO:', e.message);
  try { if (ids.length) await c.query('delete from auth.users where id = any($1)', [ids]); } catch (_) {}
  try { await c.end(); } catch (_) {}
  process.exit(1);
});

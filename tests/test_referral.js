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

// CPF valido com os mesmos pesos de public.cpf_valido()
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

async function criar(n, codigo) {
  const id = crypto.randomUUID();
  ids.push(id);
  const meta = { cpf: cpfValido() };
  if (codigo) meta.codigo_indicacao = codigo;
  await c.query(
    'insert into auth.users (id, email, raw_user_meta_data, aud, role) values ($1,$2,$3,$4,$5)',
    [id, 'teste' + n + '.' + id.slice(0, 8) + '@nexa.local', JSON.stringify(meta), 'authenticated', 'authenticated']
  );
  const r = await c.query('select ref_code from public.users where id = $1', [id]);
  return { id, ref: r.rows[0].ref_code };
}

async function depositar(id) {
  const d = await c.query(
    "insert into deposits (user_id, amount, method, status) values ($1, 20000, 'pix', 'pending') returning id",
    [id]
  );
  const depId = d.rows[0].id;
  await c.query("update deposits set status = 'confirmed' where id = $1", [depId]);
  return depId;
}

async function comissao(id) {
  const r = await c.query('select saldo_comissao from wallets where user_id = $1', [id]);
  return Number(r.rows[0].saldo_comissao);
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

  // niveis 2 e 3 exigem hold ativo do divulgador: A e B precisam operar
  await depositar(A.id);
  await depositar(B.id);
  await depositar(C.id);

  const baseA = await comissao(A.id);
  const baseB = await comissao(B.id);
  const baseC = await comissao(C.id);

  const depId = await depositar(D.id);

  const nA = (await comissao(A.id)) - baseA;
  const nB = (await comissao(B.id)) - baseB;
  const nC = (await comissao(C.id)) - baseC;

  check('N1 credita 2000 travado em C', nC, 2000);
  check('N2 credita 600 travado em B', nB, 600);
  check('N3 credita 400 travado em A', nA, 400);

  const rf = await c.query(
    'select level, amount, released, (release_at > now() + make_interval(days => 29)) as travado from referrals where deposit_id = $1 order by level',
    [depId]
  );
  console.log('REFERRALS:', JSON.stringify(rf.rows));
  check('tres referrals gravadas', rf.rows.length, 3);
  check('comissao travada por 30 dias', rf.rows.filter((r) => r.travado && !r.released).length, 3);

  const w = await c.query('select saldo_disponivel, saldo_travado from wallets where user_id = $1', [D.id]);
  check('deposito credita 20000 em D', Number(w.rows[0].saldo_disponivel), 20000);
  check('bonus 5% travado em D', Number(w.rows[0].saldo_travado), 1000);

  await c.query("update deposits set status = 'refunded' where id = $1", [depId]);

  check('estorno zera comissao N1', (await comissao(C.id)) - baseC, 0);
  check('estorno zera comissao N2', (await comissao(B.id)) - baseB, 0);
  check('estorno zera comissao N3', (await comissao(A.id)) - baseA, 0);
  const rf2 = await c.query('select count(*)::int as n from referrals where deposit_id = $1', [depId]);
  check('estorno apaga referrals', rf2.rows[0].n, 0);
  const deb = await c.query('select count(*)::int as n from wallet_debt where deposit_id = $1', [depId]);
  check('sem divida com comissao ainda travada', deb.rows[0].n, 0);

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
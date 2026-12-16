require('dotenv').config({quiet:true, path: require('path').join(__dirname,'..','.env')});
const { Client } = require('pg');
const crypto = require('crypto');
const { ssl } = require('../scripts/db-config');
const falhas = [];
function check(nome, obtido, esperado) {
  const ok = String(obtido) === String(esperado);
  console.log((ok ? 'OK   ' : 'FALHA') + ' ' + nome + ' obtido=' + obtido + ' esperado=' + esperado);
  if (!ok) falhas.push(nome);
}
(async () => {
  const c = new Client({host:process.env.PGHOST, port:+(process.env.PGPORT||5432), user:process.env.PGUSER, password:process.env.PGPASSWORD, database:process.env.PGDATABASE, ssl});
  await c.connect();
  const uid = crypto.randomUUID();
  await c.query('insert into auth.users (id,email) values ($1,$2)', [uid, 't-027-' + Date.now() + '@exa.local']);
  await c.query('insert into wallets (user_id) values ($1) on conflict do nothing', [uid]);
  const d = (await c.query("insert into deposits (user_id,amount,method) values ($1,100000,'pix') returning id", [uid])).rows[0].id;
  await c.query("update deposits set status='confirmed' where id=$1", [d]);
  let r = await c.query('select amount from tax_reserve where deposit_id=$1', [d]);
  check('taxa 6% registrada', r.rows[0] && r.rows[0].amount, '6000');
  await c.query("update deposits set status='confirmed' where id=$1", [d]);
  r = await c.query('select count(*) n from tax_reserve where deposit_id=$1', [d]);
  check('idempotente', r.rows[0].n, '1');
  r = await c.query("select count(*) n from tax_reserve where amount <> floor(100000 * 0.06)");
  check('valor confere com floor', r.rows[0].n, '0');
  await c.query('delete from deposits where id=$1', [d]);
  r = await c.query('select count(*) n from tax_reserve where deposit_id=$1', [d]);
  check('cascata limpa ao apagar deposito', r.rows[0].n, '0');
  await c.query('delete from wallets where user_id=$1', [uid]);
  await c.query('delete from auth.users where id=$1', [uid]);
  await c.end();
  console.log(falhas.length ? 'FALHOU: ' + falhas.join(', ') : 'PASS');
  if (falhas.length) process.exitCode = 1;
})();

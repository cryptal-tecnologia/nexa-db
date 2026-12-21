require('dotenv').config({quiet:true, path: require('path').join(__dirname,'..','.env')});
const assert = require('assert/strict');
const { Client } = require('pg');
const crypto = require('crypto');
const { ssl } = require('../scripts/db-config');
(async () => {
  const c = new Client({host:process.env.PGHOST, port:+(process.env.PGPORT||5432), user:process.env.PGUSER, password:process.env.PGPASSWORD, database:process.env.PGDATABASE, ssl});
  let aberta = false;
  try {
    await c.connect();
    await c.query('begin');
    aberta = true;
    const uid = crypto.randomUUID();
    await c.query('insert into auth.users (id,email) values ($1,$2)', [uid, 't-027-' + Date.now() + '@exa.local']);
    await c.query('insert into wallets (user_id) values ($1) on conflict do nothing', [uid]);
    const d = (await c.query("insert into deposits (user_id,amount,method) values ($1,100000,'pix') returning id", [uid])).rows[0].id;
    await c.query("update deposits set status='confirmed' where id=$1", [d]);
    let r = await c.query('select amount from tax_reserve where deposit_id=$1', [d]);
    assert.equal(r.rowCount, 1, 'a confirmacao deve gravar a reserva de imposto');
    assert.equal(String(r.rows[0].amount), '6000', 'a reserva deve ser 6% de 100000');
    console.log('OK    taxa de 6% registrada (6000)');
    await c.query("update deposits set status='confirmed' where id=$1", [d]);
    r = await c.query('select count(*) n from tax_reserve where deposit_id=$1', [d]);
    assert.equal(String(r.rows[0].n), '1', 'reconfirmar nao pode duplicar a reserva');
    console.log('OK    idempotente: uma linha por deposito');
    r = await c.query('select count(*) n from tax_reserve where deposit_id=$1 and amount = floor(100000 * 0.06)', [d]);
    assert.equal(String(r.rows[0].n), '1', 'o valor deve ser floor(amount * 6%)');
    console.log('OK    valor confere com floor(amount * 6%)');
    await c.query('delete from deposits where id=$1', [d]);
    r = await c.query('select count(*) n from tax_reserve where deposit_id=$1', [d]);
    assert.equal(String(r.rows[0].n), '0', 'o delete do deposito deve limpar a reserva por cascata');
    console.log('OK    cascata limpa ao apagar o deposito');
    // nada e commitado: a conta de teste so existe dentro da transacao
    r = await c.query('select count(*) n from auth.users where id=$1', [uid]);
    assert.equal(String(r.rows[0].n), '1', 'a conta de teste ainda deve estar na transacao');
    console.log('PASS');
  } catch (e) {
    console.error('FALHA', e.message);
    process.exitCode = 1;
  } finally {
    // rollback sempre, inclusive depois de assert quebrado
    if (aberta) {
      try { await c.query('rollback'); } catch (e) { console.error('FALHA no rollback:', e.message); process.exitCode = 1; }
    }
    try { await c.end(); } catch (_) {}
  }
})();

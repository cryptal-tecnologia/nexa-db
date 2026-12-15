require('dotenv').config({ quiet: true, path: require('path').join(__dirname, '..', '.env') });
const assert = require('assert/strict');
const { Client } = require('pg');

const client = new Client({
  host: process.env.PGHOST,
  port: Number(process.env.PGPORT || 5432),
  user: process.env.PGUSER,
  password: process.env.PGPASSWORD,
  database: process.env.PGDATABASE || 'postgres',
  ssl: require('../scripts/db-config').ssl,
});

const R = '9223372036854770201';

async function nega(sql, params, rotulo) {
  await client.query('savepoint nega_acl');
  try {
    await client.query(sql, params);
  } catch (e) {
    await client.query('rollback to savepoint nega_acl');
    await client.query('release savepoint nega_acl');
    assert.equal(e.code, '42501', `${rotulo}: esperava 42501, veio ${e.code} (${e.message})`);
    console.log(`ok: ${rotulo} negado (42501)`);
    return;
  }
  await client.query('rollback to savepoint nega_acl');
  await client.query('release savepoint nega_acl');
  assert.fail(`${rotulo}: deveria ter sido negado, mas passou`);
}

async function passa(sql, params, rotulo) {
  await client.query(sql, params);
  console.log(`ok: ${rotulo} permitido`);
}

(async () => {
  let inTransaction = false;
  try {
    await client.connect();
    await client.query('begin');
    inTransaction = true;

    await client.query(
      `insert into public.cron_failure_alerts_021
         (runid, jobid, job_name, status, return_message, started_at, ended_at, detected_at, notify_attempts)
       values ($1, 1, 'cryptal-liberar-bonus', 'failed', 'base test-026', now(), now(), now(), 0)`,
      [R]
    );
    console.log('ok: linha base inserida como dono');

    await client.query('set local role service_role');
    console.log('-- como service_role --');

    const lido = await client.query('select runid from public.cron_failure_alerts_021 where runid = $1', [R]);
    assert.equal(lido.rows.length, 1, 'service_role deveria ler a linha base');
    console.log('ok: select permitido');

    await nega(
      `insert into public.cron_failure_alerts_021
         (runid, jobid, job_name, status, return_message, started_at, ended_at)
       values (9223372036854770202, 1, 'cryptal-liberar-bonus', 'failed', 'x', now(), now())`,
      [], 'insert direto'
    );
    await nega('update public.cron_failure_alerts_021 set notified_at = now() where runid = $1', [R], 'update direto');
    await nega('delete from public.cron_failure_alerts_021 where runid = $1', [R], 'delete direto');

    const claim = await client.query('select * from public.claim_cron_alerts_022(20)');
    assert.ok(claim.rows.some(r => r.runid === R), 'claim deveria devolver a linha base');
    console.log('ok: claim executou e pegou a linha');

    await passa('select public.ack_cron_alert_022($1)', [R], 'ack');
    await passa('select public.dead_cron_alert_022($1)', [R], 'dead');

    const estado = await client.query('select notified_at, dead_at from public.cron_failure_alerts_021 where runid = $1', [R]);
    assert.notEqual(estado.rows[0].notified_at, null, 'ack deveria gravar notified_at via RPC');
    assert.notEqual(estado.rows[0].dead_at, null, 'dead deveria gravar dead_at via RPC');
    console.log('ok: RPCs gravaram efeito real');

    await client.query('reset role');
    await client.query('set local role anon');
    console.log('-- como anon --');

    await nega('select * from public.claim_cron_alerts_022(20)', [], 'claim para anon');
    await nega('select public.ack_cron_alert_022($1)', [R], 'ack para anon');
    await nega('select public.dead_cron_alert_022($1)', [R], 'dead para anon');

    await client.query('reset role');
    await client.query('rollback');
    inTransaction = false;
    console.log('PASS');
    process.exit(0);
  } catch (e) {
    console.error('FALHOU:', e.message);
    if (inTransaction) { try { await client.query('rollback'); } catch (_) {} }
    process.exit(1);
  } finally {
    await client.end().catch(() => {});
  }
})();

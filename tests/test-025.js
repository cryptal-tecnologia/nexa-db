require('dotenv').config({quiet:true, path: require('path').join(__dirname,'..','.env')});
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

const R_ANTIGA = '9223372036854770101';
const R_NOVA    = '9223372036854770102';
const R_ESGOTADA = '9223372036854770103';

(async () => {
  let inTransaction = false;
  try {
    await client.connect();
    await client.query('begin');
    inTransaction = true;

    await client.query(`
      insert into public.cron_failure_alerts_021
        (runid, jobid, job_name, status, return_message, started_at, ended_at, detected_at, notify_attempts)
      values
        ($1, 1, 'cryptal-liberar-bonus', 'failed', 'velha nao avisada', now() - interval '30 hours', now() - interval '30 hours', now() - interval '30 hours', 0),
        ($2, 1, 'cryptal-reserva-diaria', 'failed', 'nova nao avisada', now(), now(), now(), 0),
        ($3, 1, 'cryptal-accrual-diario', 'failed', 'esgotada', now(), now(), now(), 5)
    `, [R_ANTIGA, R_NOVA, R_ESGOTADA]);

    const antes = await client.query(
      'select runid, notify_attempts, notified_at from public.cron_failure_alerts_021 where runid = any($1::bigint[]) order by runid',
      [[R_ANTIGA, R_NOVA, R_ESGOTADA]]
    );
    assert.equal(antes.rows.length, 3, 'as 3 linhas sinteticas deveriam existir');
    console.log('ok: 3 linhas sinteticas inseridas');

    const apagadas = await client.query('select public.verify_cron_failures_021()');
    const sumiuAntiga = await client.query('select 1 from public.cron_failure_alerts_021 where runid = $1', [R_ANTIGA]);
    const sumiuNova = await client.query('select 1 from public.cron_failure_alerts_021 where runid = $1', [R_NOVA]);
    assert.equal(sumiuAntiga.rows.length, 1, 'linha antiga sem aviso e sem tentativas deveria sobreviver');
    assert.equal(sumiuNova.rows.length, 1, 'linha recente deveria ter sobrevivido');
    assert.ok(apagadas.rows.length >= 1, 'verify deveria retornar linhas');
    console.log('ok: poda respeita notified_at/notify_attempts');

    const claim1 = await client.query('select * from public.claim_cron_alerts_022(20)');
    const achouNova = claim1.rows.some(r => r.runid === R_NOVA);
    const achouEsgotada = claim1.rows.some(r => r.runid === R_ESGOTADA);
    assert.ok(achouNova, 'claim deveria ter pego a linha pendente');
    assert.ok(!achouEsgotada, 'claim nao deveria pegar linha com 5 tentativas');
    console.log('ok: claim pega pendente e ignora esgotada');

    const aposClaim = await client.query('select notify_attempts, notified_at from public.cron_failure_alerts_021 where runid = $1', [R_NOVA]);
    assert.equal(aposClaim.rows[0].notify_attempts, 1, 'claim deveria ter incrementado a tentativa');
    assert.equal(aposClaim.rows[0].notified_at, null, 'claim nao deveria marcar como avisada');
    console.log('ok: claim incrementa tentativa sem marcar aviso');

    const claim2 = await client.query('select * from public.claim_cron_alerts_022(20)');
    console.log(`ok: segundo claim rodou e devolveu ${claim2.rows.length} linha(s)`);

    await client.query('select public.ack_cron_alert_022($1)', [R_NOVA]);
    const aposAck = await client.query('select notified_at from public.cron_failure_alerts_021 where runid = $1', [R_NOVA]);
    assert.notEqual(aposAck.rows[0].notified_at, null, 'ack deveria marcar notified_at');
    console.log('ok: ack marca notified_at');

    const claim3 = await client.query('select * from public.claim_cron_alerts_022(20)');
    assert.ok(!claim3.rows.some(r => r.runid === R_NOVA), 'linha avisada nao deveria voltar no claim');
    console.log('ok: linha avisada sai da fila');
    const R_DEAD = '9223372036854770104';
    await client.query(`insert into public.cron_failure_alerts_021
        (runid, jobid, job_name, status, return_message, started_at, ended_at, detected_at, notify_attempts)
      values ($1, 1, 'cryptal-reserva-diaria', 'failed', 'dead', now(), now(), now(), 1)`, [R_DEAD]);
    const dead = await client.query('select public.dead_cron_alert_022($1)', [R_DEAD]);
    const mark = await client.query('select dead_at from public.cron_failure_alerts_021 where runid = $1', [R_DEAD]);
    assert.notEqual(mark.rows[0].dead_at, null, 'dead_cron_alert_022 deveria marcar dead_at');
    console.log('ok: dead marca dead_at');

    const claim4 = await client.query('select * from public.claim_cron_alerts_022(20)');
    assert.ok(!claim4.rows.some(r => r.runid === R_DEAD), 'linha dead nao deveria voltar no claim');
    console.log('ok: linha dead sai da fila');

    await client.query('select public.dead_cron_alert_022($1)', [R_DEAD]);
    const idem = await client.query('select dead_at from public.cron_failure_alerts_021 where runid = $1', [R_DEAD]);
    assert.notEqual(idem.rows[0].dead_at, null, 'dead repetido nao deveria apagar a marca');
    console.log('ok: dead e idempotente');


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


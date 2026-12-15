require('dotenv').config({quiet:true, path: require('path').join(__dirname,'..','.env')});
const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { Client } = require('pg');

const sql = (name) => fs.readFileSync(path.join(__dirname, '..', 'migrations', name), 'utf8').replace(/^\uFEFF/, '');
const targetJobs = [
  'cryptal-liberar-bonus',
  'cryptal-reserva-diaria',
  'cryptal-accrual-diario',
  'cryptal-cron-failure-check',
];
const client = new Client({
  host: process.env.PGHOST,
  port: Number(process.env.PGPORT || 5432),
  user: process.env.PGUSER,
  password: process.env.PGPASSWORD,
  database: process.env.PGDATABASE || 'postgres',
  ssl: require('../scripts/db-config').ssl,
});

(async () => {
  let inTransaction = false;
  try {
    await client.connect();
    await client.query('begin');
    inTransaction = true;

    const installed = await client.query(
      `select to_regclass('public.cron_failure_alerts_021') as table_name,
              to_regprocedure('public.verify_cron_failures_021()') as function_name`
    );
    if (!installed.rows[0].table_name) {
      await client.query(sql('021_cron_failure_alerts.sql'));
    } else {
      assert.ok(installed.rows[0].function_name,
        'se a tabela versionada ja existe, a funcao da mesma migration tambem deve existir');
    }

    const jobs = await client.query(
      'select jobid, jobname from cron.job where jobname = any($1::text[]) order by jobname',
      [targetJobs]
    );
    assert.deepEqual(jobs.rows.map((row) => row.jobname).sort(), targetJobs.slice().sort(),
      'os quatro jobs monitorados devem existir');

    const base = await client.query('select coalesce(max(runid), 0)::text as m from cron.job_run_details');
    let nextRunId = BigInt(base.rows[0].m);
    const insertRun = async (jobid, status, message, startAgo, endAgo) => {
      nextRunId += 1n;
      await client.query(
        `insert into cron.job_run_details (runid, jobid, status, return_message, start_time, end_time)
         values ($1, $2, $3, $4, now() - $5::interval, now() - $6::interval)`,
        [nextRunId.toString(), jobid, status, message, startAgo, endAgo]
      );
      return nextRunId.toString();
    };

    const runIds = [];
    for (const job of jobs.rows) {
      runIds.push(await insertRun(job.jobid, 'failed', 'falha sintetica do teste', '1 hour', '0'));
    }

    const stale = await insertRun(jobs.rows[0].jobid, 'failed', 'falha antiga', '25 hours', '24 hours');
    const succeeded = await insertRun(jobs.rows[0].jobid, 'succeeded', 'execucao correta', '1 hour', '0');

    const first = await client.query('select * from public.verify_cron_failures_021()');
    assert.ok(first.rowCount >= targetJobs.length,
      `deve devolver ao menos as ${targetJobs.length} falhas recentes (retornou ${first.rowCount})`);
    const returnedRunIds = new Set(first.rows.map((row) => row.runid));
    for (const id of runIds) assert.ok(returnedRunIds.has(id), `falha recente ${id} deve aparecer`);
    assert.equal(returnedRunIds.has(stale), false, 'falha anterior a 24 horas deve ser ignorada');
    assert.equal(returnedRunIds.has(succeeded), false, 'execucao sucedida deve ser ignorada');

    const recorded = await client.query(
      'select runid from public.cron_failure_alerts_021 where runid = any($1::bigint[])',
      [runIds]
    );
    assert.equal(recorded.rowCount, targetJobs.length, 'as falhas devolvidas devem ficar registradas');

    const prunedRunId = '9223372036854770001';
    const notifiedOldId = '9223372036854770002';
    const exhaustedOldId = '9223372036854770003';
    await client.query(
      `insert into public.cron_failure_alerts_021 (runid, jobid, job_name, status, return_message, started_at, ended_at)
       values ($1, $2, $3, 'failed', 'poda pendente', now() - interval '30 hours', now() - interval '29 hours')`,
      [prunedRunId, jobs.rows[0].jobid, jobs.rows[0].jobname]
    );
    await client.query(
      `insert into public.cron_failure_alerts_021 (runid, jobid, job_name, status, return_message, started_at, ended_at, notified_at)
       values ($1, $2, $3, 'failed', 'poda avisada', now() - interval '30 hours', now() - interval '29 hours', now() - interval '20 hours')`,
      [notifiedOldId, jobs.rows[0].jobid, jobs.rows[0].jobname]
    );
    await client.query(
      `insert into public.cron_failure_alerts_021 (runid, jobid, job_name, status, return_message, started_at, ended_at, notify_attempts)
       values ($1, $2, $3, 'failed', 'poda esgotada', now() - interval '30 hours', now() - interval '29 hours', 5)`,
      [exhaustedOldId, jobs.rows[0].jobid, jobs.rows[0].jobname]
    );
    const second = await client.query('select * from public.verify_cron_failures_021()');
    const recordedAgain = await client.query(
      'select count(*)::int as n from public.cron_failure_alerts_021 where runid = any($1::bigint[])',
      [runIds]
    );
    assert.equal(second.rows.filter((row) => runIds.includes(row.runid)).length, targetJobs.length,
      'repetir a verificacao deve continuar devolvendo as falhas');
    assert.equal(recordedAgain.rows[0].n, targetJobs.length, 'repetir a verificacao nao deve duplicar registros');

    const pendenteVelha = await client.query(
      'select count(*)::int as n from public.cron_failure_alerts_021 where runid = $1',
      [prunedRunId]
    );
    assert.equal(pendenteVelha.rows[0].n, 1, 'registro anterior a 24h ainda sem aviso deve sobreviver a poda');

    const avisadaVelha = await client.query(
      'select count(*)::int as n from public.cron_failure_alerts_021 where runid = $1',
      [notifiedOldId]
    );
    assert.equal(avisadaVelha.rows[0].n, 0, 'registro anterior a 24h ja avisado deve ser podado da tabela');

    const esgotadaVelha = await client.query(
      'select count(*)::int as n from public.cron_failure_alerts_021 where runid = $1',
      [exhaustedOldId]
    );
    assert.equal(esgotadaVelha.rows[0].n, 0, 'registro anterior a 24h com 5 tentativas deve ser podado da tabela');

    await client.query(sql('rollback_021.sql'));
    const removed = await client.query(
      `select to_regclass('public.cron_failure_alerts_021') as table_name,
              to_regprocedure('public.verify_cron_failures_021()') as function_name,
              (select count(*)::int from cron.job where jobname = 'cryptal-cron-failure-check') as jobs`
    );
    assert.equal(removed.rows[0].table_name, null, 'rollback deve remover a tabela da 021');
    assert.equal(removed.rows[0].function_name, null, 'rollback deve remover a funcao da 021');
    assert.equal(removed.rows[0].jobs, 0, 'rollback deve remover somente o job versionado da 021');

    await client.query(sql('021_cron_failure_alerts.sql'));
    const reapplied = await client.query(
      `select to_regclass('public.cron_failure_alerts_021') as table_name,
              to_regprocedure('public.verify_cron_failures_021()') as function_name,
              (select count(*)::int from cron.job where jobname = 'cryptal-cron-failure-check') as jobs`
    );
    assert.ok(reapplied.rows[0].table_name, 'migration deve recriar tabela apos rollback');
    assert.ok(reapplied.rows[0].function_name, 'migration deve recriar funcao apos rollback');
    assert.equal(reapplied.rows[0].jobs, 1, 'migration deve recriar o job versionado');

    await client.query('rollback');
    inTransaction = false;
    console.log('PASS: falhas cron em 24h, registro idempotente, poda e rollback/reaplicacao; transacao revertida');
  } catch (error) {
    if (inTransaction) await client.query('rollback').catch(() => {});
    console.error('FAIL:', error.message);
    process.exitCode = 1;
  } finally {
    await client.end().catch(() => {});
  }
})().catch((error) => {
  console.error('FAIL:', error.message);
  process.exitCode = 1;
});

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
      'os tres jobs monitorados devem existir');

    const runIds = [];
    for (const job of jobs.rows) {
      const inserted = await client.query(
        `insert into cron.job_run_details (jobid, status, return_message, start_time, end_time)
         values ($1, 'failed', 'falha sintetica do teste', now() - interval '1 hour', now())
         returning runid`,
        [job.jobid]
      );
      runIds.push(inserted.rows[0].runid);
    }

    const stale = await client.query(
      `insert into cron.job_run_details (jobid, status, return_message, start_time, end_time)
       values ($1, 'failed', 'falha antiga', now() - interval '25 hours', now() - interval '24 hours')
       returning runid`,
      [jobs.rows[0].jobid]
    );
    const succeeded = await client.query(
      `insert into cron.job_run_details (jobid, status, return_message, start_time, end_time)
       values ($1, 'succeeded', 'execucao correta', now() - interval '1 hour', now())
       returning runid`,
      [jobs.rows[0].jobid]
    );

    const first = await client.query('select * from public.verify_cron_failures_021()');
    assert.equal(first.rowCount, 3, 'deve devolver as tres falhas recentes');
    assert.deepEqual(first.rows.map((row) => row.job_name).sort(), targetJobs.slice().sort(),
      'deve incluir bonus, reserva e accrual');
    assert.equal(first.rows.some((row) => row.runid === stale.rows[0].runid), false,
      'falha anterior a 24 horas deve ser ignorada');
    assert.equal(first.rows.some((row) => row.runid === succeeded.rows[0].runid), false,
      'execucao sucedida deve ser ignorada');

    const recorded = await client.query(
      'select runid, job_name from public.cron_failure_alerts_021 where runid = any($1::bigint[])',
      [runIds]
    );
    assert.equal(recorded.rowCount, 3, 'as falhas devolvidas devem ficar registradas');

    const second = await client.query('select * from public.verify_cron_failures_021()');
    const recordedAgain = await client.query(
      'select count(*)::int as n from public.cron_failure_alerts_021 where runid = any($1::bigint[])',
      [runIds]
    );
    assert.equal(second.rowCount, 3, 'repetir a verificacao deve continuar devolvendo as falhas');
    assert.equal(recordedAgain.rows[0].n, 3, 'repetir a verificacao nao deve duplicar registros');

    await client.query(sql('rollback_021.sql'));
    const removed = await client.query(
      `select to_regclass('public.cron_failure_alerts_021') as table_name,
              to_regprocedure('public.verify_cron_failures_021()') as function_name,
              (select count(*)::int from cron.job where jobname = 'nexa-cron-failure-check-021') as jobs`
    );
    assert.equal(removed.rows[0].table_name, null, 'rollback deve remover a tabela da 021');
    assert.equal(removed.rows[0].function_name, null, 'rollback deve remover a funcao da 021');
    assert.equal(removed.rows[0].jobs, 0, 'rollback deve remover somente o job versionado da 021');

    await client.query(sql('021_cron_failure_alerts.sql'));
    const reapplied = await client.query(
      `select to_regclass('public.cron_failure_alerts_021') as table_name,
              to_regprocedure('public.verify_cron_failures_021()') as function_name,
              (select count(*)::int from cron.job where jobname = 'nexa-cron-failure-check-021') as jobs`
    );
    assert.ok(reapplied.rows[0].table_name, 'migration deve recriar tabela apos rollback');
    assert.ok(reapplied.rows[0].function_name, 'migration deve recriar funcao apos rollback');
    assert.equal(reapplied.rows[0].jobs, 1, 'migration deve recriar o job versionado');

    await client.query('rollback');
    inTransaction = false;
    console.log('PASS: falhas cron em 24h, registro idempotente e rollback/reaplicacao; transacao revertida');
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

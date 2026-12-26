require('dotenv').config({ quiet: true, path: require('path').join(__dirname, '..', '.env') });

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { Client } = require('pg');
const { from: copyFrom, to: copyTo } = require('pg-copy-streams');
const { ssl } = require('../scripts/db-config');

const repo = path.resolve(__dirname, '..');
const sourceBackup = path.join(repo, 'fixtures', 'restore-v8');
const sourceManifest = JSON.parse(fs.readFileSync(path.join(sourceBackup, 'manifest.json'), 'utf8'));
const schemaFile = path.join(sourceBackup, 'schema.sql');
const schemaSql = fs.readFileSync(schemaFile, 'utf8').replace(/^\uFEFF/, '');
const snapshotStamp = new Date().toISOString().replace(/[:.]/g, '-');
const snapshotDir = path.join(repo, 'backups', snapshotStamp);
const dataDir = path.join(snapshotDir, 'data');
const seedUser = '00000000-0000-4000-8000-000000002021';
const tables = [
  'accrual_log', 'bonuses', 'deposits', 'referrals', 'reserve',
  'schema_migrations', 'settings', 'transactions', 'users', 'wallets', 'withdrawals',
];
const restoreOrder = [
  'settings', 'schema_migrations', 'users', 'wallets', 'deposits', 'withdrawals',
  'transactions', 'referrals', 'accrual_log', 'bonuses', 'reserve',
];
const quoted = (identifier) => `"${identifier.replace(/"/g, '""')}"`;
const hashFile = (file) => crypto.createHash('sha256').update(fs.readFileSync(file,'utf8').replace(/\r\n/g,'\n')).digest('hex');
const baseConfig = {
  host: process.env.PGHOST,
  port: Number(process.env.PGPORT || 5432),
  user: process.env.PGUSER,
  password: process.env.PGPASSWORD,
  ssl,
  connectionTimeoutMillis: 15000,
};
const makeClient = (database) => new Client({ ...baseConfig, database });
const identifier = (name) => {
  if (!/^nexa_restore_(?:src|dst)_\d+_[0-9a-f]{8}$/.test(name)) {
    throw new Error(`Nome temporario fora do padrao permitido: ${name}`);
  }
  return quoted(name);
};

async function prepareDatabase(client) {
  await client.query('create schema if not exists auth');
  await client.query(`
    create table auth.users (
      id uuid primary key,
      email text unique,
      created_at timestamptz not null default now()
    )
  `);
  await client.query(`
    create or replace function auth.uid()
    returns uuid
    language sql
    stable
    as $$
      select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid
    $$
  `);
  await client.query(`
    create type public.tx_type as enum (
      'deposit', 'withdraw', 'withdraw_refund', 'accrual',
      'referral_n1', 'referral_n2', 'referral_n3', 'bonus',
      'bonus_unlock', 'admin_credit', 'admin_debit', 'debt_settle'
    )
  `);
  await client.query(schemaSql);
}

async function seedDatabase(client) {
  await client.query('begin');
  try {
    await client.query(`
      insert into public.settings (key, value) values
        ('min_deposit', 20000),
        ('min_withdraw', 5000),
        ('daily_rate_bps', 100),
        ('referral_n1_bps', 800),
        ('referral_n2_bps', 500),
        ('referral_n3_bps', 200),
        ('bonus_first_deposit_bps', 500),
        ('bonus_lock_days', 30),
        ('reserve_pct_bps', 2500),
        ('withdraw_sla_hours', 24)
    `);
    await client.query(`
      insert into public.schema_migrations (version, applied_at) values
        ('001_schema', now()), ('002_auth_registration', now()),
        ('003_release_expired_bonuses', now()), ('004_accrual', now()),
        ('005_referrals', now()), ('006_referral_estorno', now()),
        ('007_reserva', now()), ('008_refund_blindado', now())
    `);
    await client.query('insert into auth.users (id, email) values ($1, $2)', [seedUser, 'restore-seed@nexa.invalid']);
    await client.query(
      'insert into public.users (id, email, ref_code) values ($1, $2, $3)',
      [seedUser, 'restore-seed@nexa.invalid', 'RESTORESEED']
    );
    await client.query('insert into public.wallets (user_id) values ($1)', [seedUser]);

    const deposit = await client.query(
      `insert into public.deposits (user_id, amount, method, external_reference)
       values ($1, 20000, 'pix', $2) returning id`,
      [seedUser, seedUser]
    );
    await client.query("update public.deposits set status = 'confirmed' where id = $1", [deposit.rows[0].id]);
    await client.query('commit');

    await client.query('begin');
    await client.query(
      `insert into public.withdrawals (user_id, amount, method, destination)
       values ($1, 5000, 'pix', 'restore-seed@nexa.invalid')`,
      [seedUser]
    );
    await client.query('commit');
  } catch (error) {
    await client.query('rollback').catch(() => {});
    throw error;
  }
}

async function exportTable(client, query, file) {
  const stream = client.query(copyTo(query));
  await pipeline(stream, fs.createWriteStream(file));
}

async function importTable(client, query, file) {
  await pipeline(fs.createReadStream(file), client.query(copyFrom(query)));
}

async function rowCounts(client) {
  const counts = {};
  for (const table of tables) {
    const result = await client.query(`select count(*)::bigint as n from public.${quoted(table)}`);
    counts[table] = Number(result.rows[0].n);
  }
  return counts;
}

async function assertLedgerReconciles(client, label) {
  const result = await client.query(`
    select w.user_id, w.saldo_disponivel, w.saldo_travado, w.saldo_comissao,
           coalesce(l.saldo_disponivel, 0) as ledger_disponivel,
           coalesce(l.saldo_travado, 0) as ledger_travado,
           coalesce(l.saldo_comissao, 0) as ledger_comissao
      from public.wallets as w
      left join lateral (
        select
          (select t.balance_after from public.transactions as t where t.user_id = w.user_id and t.column_affected = 'saldo_disponivel' order by t.created_at desc, t.id desc limit 1) as saldo_disponivel,
          (select t.balance_after from public.transactions as t where t.user_id = w.user_id and t.column_affected = 'saldo_travado' order by t.created_at desc, t.id desc limit 1) as saldo_travado,
          (select t.balance_after from public.transactions as t where t.user_id = w.user_id and t.column_affected = 'saldo_comissao' order by t.created_at desc, t.id desc limit 1) as saldo_comissao
      ) as l on true
     where w.saldo_disponivel is distinct from coalesce(l.saldo_disponivel, 0)
        or w.saldo_travado is distinct from coalesce(l.saldo_travado, 0)
        or w.saldo_comissao is distinct from coalesce(l.saldo_comissao, 0)
  `);
  assert.equal(result.rowCount, 0,
    `${label}: ledger deve reconciliar com todas as colunas da carteira; divergencias=${JSON.stringify(result.rows)}`);
}

async function removeDatabase(admin, name) {
  const db = identifier(name);
  await admin.query(`alter database ${db} allow_connections false`).catch(() => {});
  await admin.query('select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()', [name]).catch(() => {});
  await admin.query(`drop database if exists ${db} with (force)`);
}

(async () => {
  const actualSchemaHash = hashFile(schemaFile);
  assert.equal(actualSchemaHash, sourceManifest.schema_sha256, 'o hash do schema v8 de origem deve validar');

  const admin = makeClient(process.env.PGDATABASE || 'postgres');
  const suffix = `${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
  const sourceDb = `nexa_restore_src_${suffix}`;
  const targetDb = `nexa_restore_dst_${suffix}`;
  let sourceCreated = false;
  let targetCreated = false;
  let snapshotCreated = false;
  let source;
  let target;
  let skipped = false;

  try {
    await admin.connect();
    const capability = await admin.query(`
      select current_setting('server_version_num')::int as server_version_num,
             (select rolcreatedb from pg_roles where rolname = current_user) as can_create_db
    `);
    if (!capability.rows[0].can_create_db) {
      console.log('SKIP: a role atual nao possui CREATEDB; restore temporario nao executado.');
      skipped = true;
      return;
    }

    await admin.query(`create database ${identifier(sourceDb)}`);
    sourceCreated = true;
    await admin.query(`create database ${identifier(targetDb)}`);
    targetCreated = true;
    source = makeClient(sourceDb);
    target = makeClient(targetDb);
    await source.connect();
    await target.connect();

    await prepareDatabase(source);
    await prepareDatabase(target);
    await seedDatabase(source);

    fs.mkdirSync(dataDir, { recursive: true });
    snapshotCreated = true;
    fs.copyFileSync(schemaFile, path.join(snapshotDir, 'schema.sql'));
    const dataHashes = {};
    const counts = await rowCounts(source);
    for (const table of tables) {
      const fileName = `${table}.csv`;
      const tableSql = `copy (select * from public.${quoted(table)}) to stdout with (format csv, header true)`;
      const file = path.join(dataDir, fileName);
      await exportTable(source, tableSql, file);
      dataHashes[fileName] = hashFile(file);
    }
    const authFile = path.join(dataDir, 'auth_users.csv');
    await exportTable(source, 'copy (select id, email, created_at from auth.users) to stdout with (format csv, header true)', authFile);
    dataHashes['auth_users.csv'] = hashFile(authFile);

    const manifest = {
      stamp: snapshotStamp,
      schema_version: 8,
      source_backup: sourceManifest.stamp,
      source_commit: sourceManifest.commit,
      schema_sha256: actualSchemaHash,
      data_sha256: dataHashes,
      contagens: counts,
      auth_users: 1,
      tabelas: tables.length,
    };
    fs.writeFileSync(path.join(snapshotDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`);

    assert.equal(hashFile(path.join(snapshotDir, 'schema.sql')), actualSchemaHash);
    for (const [fileName, expectedHash] of Object.entries(dataHashes)) {
      assert.equal(hashFile(path.join(dataDir, fileName)), expectedHash, `hash do snapshot ${fileName}`);
    }

    await target.query('begin');
    try {
      await importTable(target,
        'copy auth.users (id, email, created_at) from stdin with (format csv, header true)',
        authFile
      );
      for (const table of restoreOrder) {
        await target.query(`alter table public.${quoted(table)} disable trigger user`);
      }
      for (const table of restoreOrder) {
        const file = path.join(dataDir, `${table}.csv`);
        await importTable(
          target,
          `copy public.${quoted(table)} from stdin with (format csv, header true)`,
          file
        );
      }
      for (const table of restoreOrder) {
        await target.query(`alter table public.${quoted(table)} enable trigger user`);
      }
      await target.query('commit');
    } catch (error) {
      await target.query('rollback').catch(() => {});
      throw error;
    }

    const restoredCounts = await rowCounts(target);
    for (const table of ['deposits', 'withdrawals', 'transactions', 'wallets']) {
      assert.equal(restoredCounts[table], counts[table], `${table}: contagem restaurada deve bater com o snapshot`);
    }
    assert.deepEqual(restoredCounts, counts, 'contagens de todas as tabelas publicas devem bater');
    const authOrigem = Number((await source.query('select count(*)::int as n from auth.users')).rows[0].n);
    const authRestaurado = Number((await target.query('select count(*)::int as n from auth.users')).rows[0].n);
    assert.equal(authRestaurado, authOrigem, 'auth.users: contagem restaurada deve bater com a origem do snapshot');
    assert.equal(authRestaurado, manifest.auth_users, 'auth.users: contagem restaurada deve bater com o manifest');
    await assertLedgerReconciles(source, 'origem do snapshot');
    await assertLedgerReconciles(target, 'banco restaurado');

    console.log(`PASS: restore COPY v${manifest.schema_version}; contagens e ledger conferidos.`);
    console.log(`Snapshot gerado: ${snapshotDir}`);
    console.log(JSON.stringify({ contagens: counts, auth_users: manifest.auth_users }, null, 2));
  } catch (error) {
    console.error('FAIL:', error.message);
    process.exitCode = 1;
  } finally {
    if (source) await source.end().catch(() => {});
    if (target) await target.end().catch(() => {});
    if (admin.connection) {
      if (targetCreated) await removeDatabase(admin, targetDb).catch((error) => {
        console.error('Nao foi possivel remover o banco temporario de restore:', error.message);
        process.exitCode = 1;
      });
      if (sourceCreated) await removeDatabase(admin, sourceDb).catch((error) => {
        console.error('Nao foi possivel remover o banco temporario de origem:', error.message);
        process.exitCode = 1;
      });
      const restantes = await admin.query('select datname from pg_database where datname = any($1)', [[sourceDb, targetDb]]).catch(() => ({ rowCount: -1, rows: [] }));
      await admin.end().catch(() => {});
      if (restantes.rowCount >= 0) {
        assert.equal(restantes.rowCount, 0, 'nenhum banco temporario pode sobrar apos a falha: ' + restantes.rows.map((r) => r.datname).join(', '));
      }
    }
    if (snapshotCreated && process.exitCode) {
      const resolved = path.resolve(snapshotDir);
      const allowedRoot = path.resolve(repo, 'backups') + path.sep;
      if (resolved.startsWith(allowedRoot) && /^\d{4}-\d{2}-\d{2}T[\d-]+Z$/.test(path.basename(resolved))) {
        fs.rmSync(resolved, { recursive: true, force: true });
      }
    }
    if (skipped) process.exitCode = 0;
  }
})().catch((error) => {
  console.error('FAIL:', error.message);
  process.exitCode = 1;
});

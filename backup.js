require('dotenv').config({ quiet: true });
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execSync } = require('child_process');
const { Client } = require('pg');

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const dir = path.join('backups', stamp);
fs.mkdirSync(dir, { recursive: true });

const q = (label, sql) => ({ label, sql });

(async () => {
  const c = new Client({ host: process.env.PGHOST, port: process.env.PGPORT, database: process.env.PGDATABASE, user: process.env.PGUSER, password: process.env.PGPASSWORD, ssl: { rejectUnauthorized: false } });
  await c.connect();

  const parts = [];
  const w = (s) => parts.push(s);

  w('-- backup nexa-db ' + stamp);
  try { w('-- commit: ' + execSync('git rev-parse HEAD').toString().trim()); } catch (_) {}
  w('-- executar com psql numa base vazia: psql -f schema.sql');
  w('begin;');
  w('set client_min_messages = warning;');
  w('create extension if not exists pgcrypto;');
  w('');

  const tables = (await c.query(`select relname from pg_class where relkind='r' and relnamespace='public'::regnamespace order by 1`)).rows.map(r => r.relname);
  const cols = (await c.query(`select c.relname, a.attname, format_type(a.atttypid,a.atttypmod) t, a.attnotnull nn, pg_get_expr(d.adbin,d.adrelid) def, a.attnum
    from pg_class c join pg_attribute a on a.attrelid=c.oid and a.attnum>0 and not a.attisdropped
    left join pg_attrdef d on d.adrelid=c.oid and d.adnum=a.attnum
    where c.relkind='r' and c.relnamespace='public'::regnamespace order by c.relname, a.attnum`)).rows;

  for (const t of tables) {
    const tc = cols.filter(x => x.relname === t);
    w(`create table ${t} (`);
    w(tc.map(x => `  ${x.attname} ${x.t}${x.def ? ' default ' + x.def : ''}${x.nn ? ' not null' : ''}`).join(',\n'));
    w(');');
  }
  w('');

  for (const row of (await c.query(`select conrelid::regclass t, conname, pg_get_constraintdef(oid) def from pg_constraint where connamespace='public'::regnamespace and contype in ('p','u','f','c') order by 1,2`)).rows) {
    w(`alter table ${row.t} add constraint ${row.conname} ${row.def};`);
  }
  w('');

  for (const row of (await c.query(`select indexdef from pg_indexes where schemaname='public' order by 1`)).rows) {
    if (!/^create (unique )?index/.test(row.indexdef)) continue;
    if (/_pkey$/.test(row.indexdef)) continue;
    w(row.indexdef.replace(/;$/, '') + ';');
  }
  w('');

  for (const row of (await c.query(`select sequencename from pg_sequences where schemaname='public'`)).rows) {
    w(`-- sequence ${row.sequencename}`);
  }

  for (const row of (await c.query(`select proname, pg_get_functiondef(oid) def from pg_proc where pronamespace='public'::regnamespace and prokind in ('f','p') order by proname`)).rows) {
    w(row.def.trim().replace(/;$/, '') + ';');
    w('');
  }

  for (const row of (await c.query(`select c.relname, pg_get_triggerdef(t.oid) def from pg_trigger t join pg_class c on c.oid=t.tgrelid where not t.tgisinternal and c.relnamespace='public'::regnamespace order by 1`)).rows) {
    w(row.def + ';');
  }
  w('');

  const rls = (await c.query(`select relname, relrowsecurity from pg_class where relkind='r' and relnamespace='public'::regnamespace and relrowsecurity`)).rows;
  for (const row of rls) w(`alter table ${row.relname} enable row level security;`);
  for (const row of (await c.query(`select tablename, policyname, cmd, roles::text[] roles, qual, with_check from pg_policies where schemaname='public' order by 1,2`)).rows) {
    const roles = row.roles.join(', ');
    w(`create policy "${row.policyname}" on ${row.tablename} for ${row.cmd} to ${roles}${row.qual ? ' using (' + row.qual + ')' : ''}${row.with_check ? ' with check (' + row.with_check + ')' : ''};`);
  }
  w('commit;');
  w('');

  const odir = path.join(dir, 'data');
  fs.mkdirSync(odir, { recursive: true });
  const counts = {};
  for (const t of tables) {
    const rows = (await c.query(`select * from ${t}`)).rows;
    counts[t] = rows.length;
    fs.writeFileSync(path.join(odir, t + '.json'), rows.map(r => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : ''));
  }
  await c.end();

  fs.writeFileSync(path.join(dir, 'schema.sql'), parts.join('\n'));
  const sha = crypto.createHash('sha256').update(fs.readFileSync(path.join(dir, 'schema.sql'))).digest('hex');
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ stamp, commit: (() => { try { return execSync('git rev-parse HEAD').toString().trim(); } catch (_) { return null; } })(), schema_sha256: sha, contagens: counts, tabelas: tables.length }, null, 2));

  const bytes = (p) => fs.statSync(p).size;
  console.log('PASTA:', dir);
  console.log('schema.sql:', bytes(path.join(dir, 'schema.sql')), 'bytes');
  console.log('manifest.json:', bytes(path.join(dir, 'manifest.json')), 'bytes');
  console.log('sha256:', sha);
  console.log('linhas por tabela:', JSON.stringify(counts));
})().catch(e => { console.error('FALHOU:', e.message); process.exit(1); });

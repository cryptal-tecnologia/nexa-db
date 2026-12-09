require("dotenv").config();
const { Client } = require("pg");
(async () => {
  const c = new Client({ host: process.env.PGHOST, port: 5432, user: process.env.PGUSER, password: process.env.PGPASSWORD, database: process.env.PGDATABASE, ssl: { rejectUnauthorized: false } });
  await c.connect();
  console.log("=== COLISAO: bonus aberto + saque pendente ===");
  const col = await c.query(`
    select w.user_id,
           (select coalesce(sum(b.amount),0) from bonuses b where b.user_id=w.user_id and not b.unlocked) as bonus_aberto,
           (select coalesce(sum(x.amount),0) from withdrawals x where x.user_id=w.user_id and x.status in ('pending','processing')) as saque_pendente,
           w.saldo_travado
      from wallets w
     where exists (select 1 from bonuses b where b.user_id=w.user_id and not b.unlocked)
        or exists (select 1 from withdrawals x where x.user_id=w.user_id and x.status in ('pending','processing'))
     order by w.user_id`);
  console.table(col.rows);
  console.log("=== BACKFILL vs saldo_travado (global) ===");
  const tot = await c.query(`
    select (select coalesce(sum(amount),0) from bonuses where not unlocked) as bonus_total,
           (select coalesce(sum(amount),0) from withdrawals where status in ('pending','processing')) as saque_total,
           (select coalesce(sum(saldo_travado),0) from wallets) as travado_total`);
  console.table(tot.rows);
  console.log("=== OBJETOS QUE CITAM saldo_travado ===");
  const dep = await c.query(`
    select n.nspname||'.'||p.proname as objeto, p.prokind
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace
     where p.prosrc ilike '%saldo_travado%' and n.nspname not in ('pg_catalog','information_schema')`);
  console.table(dep.rows);
  const vw = await c.query(`
    select schemaname||'.'||viewname as objeto, definition
      from pg_views where definition ilike '%saldo_travado%' and schemaname not in ('pg_catalog','information_schema')`);
  console.table(vw.rows);
  const gen = await c.query(`
    select table_name, column_name, generation_expression
      from information_schema.columns
     where is_generated='ALWAYS' and generation_expression ilike '%saldo_travado%'`);
  console.table(gen.rows);
  console.log("=== COLUNAS bonuses / wallet_debt ===");
  const bc = await c.query("select table_name, column_name, data_type, is_nullable, column_default from information_schema.columns where table_name in ('bonuses','wallet_debt') order by table_name, ordinal_position");
  console.table(bc.rows);
  await c.end();
})();
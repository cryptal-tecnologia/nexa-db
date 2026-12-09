require("dotenv").config();
const { Client } = require("pg");
(async () => {
  const c = new Client({ host: process.env.PGHOST, port: 5432, user: process.env.PGUSER, password: process.env.PGPASSWORD, database: process.env.PGDATABASE, ssl: { rejectUnauthorized: false } });
  await c.connect();
  console.log("=== COLUNAS wallets ===");
  const a = await c.query("select column_name, data_type, is_nullable, column_default from information_schema.columns where table_name='wallets' order by ordinal_position");
  console.table(a.rows);
  console.log("=== TRIGGERS wallets ===");
  const t = await c.query("select tgname, pg_get_triggerdef(oid) as d from pg_trigger where tgrelid='public.wallets'::regclass and not tgisinternal");
  t.rows.forEach(r => console.log(r.tgname + " :: " + r.d));
  console.log("=== FUNCOES QUE INSEREM EM wallets ===");
  const i = await c.query("select proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.prosrc ilike '%insert into public.wallets%'");
  console.table(i.rows);
  await c.end();
})();
require("dotenv").config();
const { Client } = require("pg");
(async () => {
  const c = new Client({ host: process.env.PGHOST, port: 5432, user: process.env.PGUSER, password: process.env.PGPASSWORD, database: process.env.PGDATABASE, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const k = await c.query("select conname, pg_get_constraintdef(oid) as def from pg_constraint where conrelid='public.wallets'::regclass");
  console.log("=== CONSTRAINTS wallets ==="); console.table(k.rows);
  const t = await c.query("select tgname, pg_get_triggerdef(oid) as def from pg_trigger where tgrelid='public.deposits'::regclass and not tgisinternal");
  console.log("=== TRIGGERS deposits ==="); t.rows.forEach(r => console.log(r.tgname + " :: " + r.def));
  const b = await c.query("select pg_get_functiondef(oid) as d from pg_proc where proname='deposits_referral'");
  console.log("=== CORPO deposits_referral ==="); console.log(b.rows[0].d);
  await c.end();
})();
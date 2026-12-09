require("dotenv").config();
const { Client } = require("pg");
(async () => {
  const c = new Client({ host: process.env.PGHOST, port: 5432, user: process.env.PGUSER, password: process.env.PGPASSWORD, database: process.env.PGDATABASE, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const f = await c.query("select p.proname from pg_proc p where p.pronamespace='public'::regnamespace and pg_get_functiondef(p.oid) ilike '%bonuses%'");
  console.log("=== FUNCOES QUE TOCAM bonuses ==="); console.table(f.rows);
  const e = await c.query("select pg_get_functiondef(oid) as d from pg_proc where proname='deposits_referral_estorno'");
  console.log("=== CORPO deposits_referral_estorno ==="); console.log(e.rows[0].d);
  await c.end();
})();
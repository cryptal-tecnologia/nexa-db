require("dotenv").config();
const { Client } = require("pg");
(async () => {
  const c = new Client({ host: process.env.PGHOST, port: 5432, user: process.env.PGUSER, password: process.env.PGPASSWORD, database: process.env.PGDATABASE, ssl: { rejectUnauthorized: false } });
  await c.connect();
  for (const n of ["accrual_diario","liberar_bonus_vencidos"]) {
    const r = await c.query("select pg_get_functiondef(oid) as d, prosecdef, proowner::regrole as owner, proconfig from pg_proc where proname=$1", [n]);
    console.log("### " + n + " | prosecdef=" + r.rows[0].prosecdef + " owner=" + r.rows[0].owner + " config=" + r.rows[0].proconfig);
    console.log(r.rows[0].d);
  }
  await c.end();
})();
require("dotenv").config();
const { Client } = require("pg");
(async () => {
  const c = new Client({ host: process.env.PGHOST, port: 5432, user: process.env.PGUSER, password: process.env.PGPASSWORD, database: process.env.PGDATABASE, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const d = await c.query("select pg_get_functiondef(oid) as d from pg_proc where proname='withdrawals_transicao'");
  console.log(d.rows[0].d);
  await c.end();
})();
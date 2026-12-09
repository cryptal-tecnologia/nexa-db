require("dotenv").config();
const { Client } = require("pg");
(async () => {
  const c = new Client({ host: process.env.PGHOST, port: 5432, user: process.env.PGUSER, password: process.env.PGPASSWORD, database: process.env.PGDATABASE, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const h = await c.query("select pg_get_functiondef(oid) as d from pg_proc where proname='handle_new_cryptal_user'");
  console.log("### handle_new_cryptal_user"); console.log(h.rows[0].d);
  const v = await c.query("select version()");
  console.log("PG:", v.rows[0].version);
  await c.end();
})();
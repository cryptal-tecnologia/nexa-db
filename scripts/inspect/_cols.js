require("dotenv").config();
const { Client } = require("pg");
(async () => {
  const c = new Client({ host: process.env.PGHOST, port: 5432, user: process.env.PGUSER, password: process.env.PGPASSWORD, database: process.env.PGDATABASE, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const r = await c.query("select table_name, column_name, data_type from information_schema.columns where table_name in ('withdrawals','deposits','transactions') order by table_name, ordinal_position");
  console.table(r.rows);
  await c.end();
})();
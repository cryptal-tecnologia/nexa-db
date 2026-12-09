require("dotenv").config();
const { Client } = require("pg");
(async () => {
  const c = new Client({ host: process.env.PGHOST, port: 5432, user: process.env.PGUSER, password: process.env.PGPASSWORD, database: process.env.PGDATABASE, ssl: { rejectUnauthorized: false } });
  await c.connect();
  console.log("=== CORPO reserva_diaria ===");
  const def = await c.query("select pg_get_functiondef(oid) as d from pg_proc where proname='reserva_diaria'");
  console.log(def.rows[0].d);
  console.log("=== INDICES reserve ===");
  const idx = await c.query("select indexdef from pg_indexes where tablename='reserve'");
  console.table(idx.rows);
  console.log("=== COLUNAS reserve ===");
  const col = await c.query("select column_name, data_type from information_schema.columns where table_name='reserve' order by ordinal_position");
  console.table(col.rows);
  console.log("=== LINHAS reserve ===");
  const cnt = await c.query("select * from reserve order by 1");
  console.table(cnt.rows);
  await c.end();
})();
require("dotenv").config();
const { Client } = require("pg");
(async () => {
  const c = new Client({ host: process.env.PGHOST, port: 5432, user: process.env.PGUSER, password: process.env.PGPASSWORD, database: process.env.PGDATABASE, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const u = "29c9732a-827f-495c-804b-02e5fffa1f48";
  const w = await c.query("select id, amount, status, method, destination, requested_at, paid_at from withdrawals where user_id=$1 order by requested_at", [u]);
  console.log("=== WITHDRAWALS ==="); console.table(w.rows);
  const d = await c.query("select id, amount, status, method, confirmed_at, created_at from deposits where user_id=$1 order by created_at", [u]);
  console.log("=== DEPOSITS ==="); console.table(d.rows);
  const t = await c.query("select id, type::text, amount, column_affected, ref_table, ref_id, note, created_at from transactions where user_id=$1 order by created_at", [u]);
  console.log("=== LEDGER ==="); console.table(t.rows);
  const sum = await c.query("select coalesce(sum(case when column_affected='saldo_disponivel' then amount when column_affected='saldo_travado' then amount else 0 end),0) as soma_ledger from transactions where user_id=$1", [u]);
  console.log("SOMA LEDGER:", sum.rows[0].soma_ledger);
  await c.end();
})();
require("dotenv").config();
const { Client } = require("pg");
(async () => {
  const c = new Client({ host: process.env.PGHOST, port: 5432, user: process.env.PGUSER, password: process.env.PGPASSWORD, database: process.env.PGDATABASE, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const r = await c.query("select user_id, sum(amount) filter (where column_affected='saldo_travado') as travado_ledger, sum(amount) filter (where column_affected='saldo_travado' and ref_table='bonuses') as travado_bonus, sum(amount) filter (where column_affected='saldo_travado' and ref_table='withdrawals') as travado_saque from transactions group by user_id");
  console.table(r.rows);
  const b = await c.query("select id, user_id, amount, locked_until, unlocked from bonuses");
  console.table(b.rows);
  await c.end();
})();
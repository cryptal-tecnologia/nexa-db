require("dotenv").config();
const fs = require("fs");
const { Client } = require("pg");
(async () => {
  const file = process.argv[2];
  const rollback = process.argv[3] === "rollback";
  const sql = fs.readFileSync(file, "utf8").replace(/^\uFEFF/, "");
  const c = new Client({ host: process.env.PGHOST, user: process.env.PGUSER, password: process.env.PGPASSWORD, database: process.env.PGDATABASE, ssl: { rejectUnauthorized: false } });
  await c.connect();
  try {
    await c.query("begin");
    await c.query(sql);
    await c.query(rollback ? "rollback" : "commit");
    console.log((rollback ? "ROLLBACK ok: " : "aplicado: ") + file);
  } catch (e) {
    await c.query("rollback");
    console.error("falhou:", e.message);
    process.exitCode = 1;
  } finally {
    await c.end();
  }
})();

require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');

async function main() {
  const requestedFile = process.argv[2];
  if (!requestedFile) {
    console.error('Erro: informe o caminho para o arquivo SQL. Uso: node run.js <arquivo.sql>');
    process.exitCode = 1;
    return;
  }

  const sqlPath = path.resolve(requestedFile);
  let sql;
  try {
    sql = fs.readFileSync(sqlPath, 'utf8');
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
    return;
  }

  const client = new Client({
    host: process.env.PGHOST,
    port: Number(process.env.PGPORT || 5432),
    user: process.env.PGUSER,
    password: process.env.PGPASSWORD,
    database: process.env.PGDATABASE || 'postgres',
    ssl: { rejectUnauthorized: false },
  });

  let transactionStarted = false;
  const statements = sql
    .split(/;\s*\n/)
    .map((statement) => statement.trim())
    .filter(Boolean);

  try {
    await client.connect();
    console.log(`conectado em ${process.env.PGHOST} como ${process.env.PGUSER}`);
    await client.query('BEGIN');
    transactionStarted = true;
    for (const statement of statements) {
      const result = await client.query(statement);
      if (result.rows && result.rows.length > 0) {
        const label = statement.replace(/\s+/g, ' ').slice(0, 120);
        console.log(`--- ${label} ---`);
        try {
          console.table(result.rows);
        } catch (_) {
          console.log(JSON.stringify(result.rows, null, 2));
        }
      }
    }
    await client.query('COMMIT');
    transactionStarted = false;

    console.log(`OK: ${sqlPath} — ${Buffer.byteLength(sql, 'utf8')} bytes executados`);
    console.log(`PGUSER=${process.env.PGUSER || ''}`);
    console.log(`PGHOST=${process.env.PGHOST || ''}`);
  } catch (err) {
    if (transactionStarted) {
      try {
        await client.query('ROLLBACK');
      } catch (_) {}
    }
    console.error(err.message);
    process.exitCode = 1;
  } finally {
    try {
      await client.end();
    } catch (_) {}
  }
}

main().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});

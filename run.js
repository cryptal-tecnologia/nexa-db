require('dotenv').config();
const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const { ssl } = require('./scripts/db-config');

const PADRAO_MIGRATION = /^\d{3}_[a-z0-9]+(_[a-z0-9]+)*\.sql$/;

function versaoDe(sqlPath) {
  const nome = path.basename(sqlPath);
  if (!PADRAO_MIGRATION.test(nome)) {
    console.error(`Nome fora do padrao de migration: ${nome}`);
    console.error('Esperado: NNN_nome_em_snake_case.sql, com 3 digitos, apenas minusculas, digitos e _ no nome, extensao .sql obrigatoria.');
    console.error('Exemplos aceitos: 037_operar_confirmacao.sql, 099_validate.sql. Rollback, teste e SQL avulso ficam de fora.');
    process.exit(1);
  }
  return nome.slice(0, -4);
}

async function main() {
  const file = process.argv[2];
  if (!file) { console.error('Uso: node run.js <arquivo.sql>'); process.exit(1); }
  const sqlPath = path.resolve(file);
  const version = versaoDe(sqlPath);
  const sql = fs.readFileSync(sqlPath, 'utf8').replace(/^\uFEFF/, '');
  const client = new Client({
    host: process.env.PGHOST,
    port: Number(process.env.PGPORT || 5432),
    user: process.env.PGUSER,
    password: process.env.PGPASSWORD,
    database: process.env.PGDATABASE || 'postgres',
    ssl,
  });
  try {
    await client.connect();
    console.log(`conectado em ${process.env.PGHOST}`);
    await client.query('BEGIN');
    await client.query(sql);
    const has = await client.query("select 1 from information_schema.tables where table_schema='public' and table_name='schema_migrations'");
    if (has.rowCount > 0) {
      await client.query('insert into schema_migrations (version) values ($1) on conflict do nothing', [version]);
    }
    await client.query('COMMIT');
    console.log(`OK: ${version} aplicado (${Buffer.byteLength(sql, 'utf8')} bytes)`);
  } catch (err) {
    try { await client.query('ROLLBACK'); } catch (_) {}
    console.error('FALHOU (rollback feito):', err.message);
    process.exitCode = 1;
  } finally {
    try { await client.end(); } catch (_) {}
  }
}
main();


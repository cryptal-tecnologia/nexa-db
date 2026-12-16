require('dotenv').config({quiet:true, path: require('path').join(__dirname,'..','.env')});
const { Client } = require('pg');
const { ssl } = require('./db-config');
const fs = require('fs');
const arg = process.argv[2];
const sql = arg && arg.endsWith('.sql') && fs.existsSync(arg) ? fs.readFileSync(arg, 'utf8') : arg;
(async () => {
  const c = new Client({host:process.env.PGHOST, port:+(process.env.PGPORT||5432), user:process.env.PGUSER, password:process.env.PGPASSWORD, database:process.env.PGDATABASE||'postgres', ssl});
  try { await c.connect(); const r = await c.query(sql); console.log(JSON.stringify(r.rows, null, 2)); }
  catch (e) { console.error('FALHOU:', e.message); process.exitCode = 1; }
  finally { try { await c.end(); } catch (_) {} }
})();

require('dotenv').config({quiet:true, path: require('path').join(__dirname,'..','.env')});
const { Client } = require('pg');
const { ssl } = require('./db-config');
(async () => {
  const c = new Client({host:process.env.PGHOST, port:+(process.env.PGPORT||5432), user:process.env.PGUSER, password:process.env.PGPASSWORD, database:process.env.PGDATABASE||'postgres', ssl});
  try {
    await c.connect();
    const r = await c.query("select current_user as usuario, version() as versao, (select ssl from pg_stat_ssl where pid = pg_backend_pid()) as tls");
    console.log(JSON.stringify(r.rows[0], null, 2));
  } catch (e) { console.error('FALHOU:', e.message); process.exitCode = 1; }
  finally { try { await c.end(); } catch (_) {} }
})();

const {Client}=require('pg');
require('dotenv').config({quiet:true});
const {ssl}=require('./db-config');
(async()=>{
  const c=new Client({host:process.env.PGHOST,port:+(process.env.PGPORT||5432),user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE,ssl});
  await c.connect();
  const jobs=await c.query(`select jobname, schedule, active from cron.job order by jobname`);
  console.table(jobs.rows);
  const t=await c.query(`select to_regclass('public.cron_failure_alerts_021') as tabela`);
  console.table(t.rows);
  const m=await c.query(`select version from schema_migrations where version like '021%'`);
  console.table(m.rows);
  await c.end();
})().catch(e=>{console.error(e.message);process.exit(1)});

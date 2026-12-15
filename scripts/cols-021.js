const {Client}=require('pg');
require('dotenv').config({quiet:true});
const {ssl}=require('./db-config');
(async()=>{
  const c=new Client({host:process.env.PGHOST,port:+(process.env.PGPORT||5432),user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE,ssl});
  await c.connect();
  const r=await c.query("select column_name, data_type from information_schema.columns where table_name='cron_failure_alerts_021' order by ordinal_position");
  console.table(r.rows);
  await c.end();
})().catch(e=>{console.error(e.message);process.exit(1)});

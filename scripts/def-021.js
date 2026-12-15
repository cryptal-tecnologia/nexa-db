const {Client}=require('pg');
require('dotenv').config({quiet:true});
const {ssl}=require('./db-config');
(async()=>{
  const c=new Client({host:process.env.PGHOST,port:+(process.env.PGPORT||5432),user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE,ssl});
  await c.connect();
  const r=await c.query("select pg_get_functiondef('public.verify_cron_failures_021()'::regprocedure) as def");
  console.log(r.rows[0].def);
  await c.end();
})().catch(e=>{console.error(e.message);process.exit(1)});

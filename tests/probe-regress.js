require('dotenv').config({quiet:true, path: require('path').join(__dirname,'..','.env')});
const{Client}=require('pg');
const acao=process.argv[2]||'aplica';
const sql = acao==='reverte'
  ? "revoke update on withdrawals from authenticated"
  : "grant update on withdrawals to authenticated";
(async()=>{const c=new Client({host:process.env.PGHOST,port:+(process.env.PGPORT||5432),user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE,ssl: require('../scripts/db-config').ssl});
await c.connect(); await c.query(sql); console.log(acao+': '+sql); await c.end();})()


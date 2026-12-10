require('dotenv').config({quiet:true, path: require('path').join(__dirname,'..','.env')});
const fs=require('fs');
const{Client}=require('pg');
(async()=>{
const c=new Client({host:process.env.PGHOST,port:+(process.env.PGPORT||5432),user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE,ssl: require('../scripts/db-config').ssl});
await c.connect(); await c.query('begin');
await c.query(fs.readFileSync(__dirname+'/../migrations/019_rate_limit.sql','utf8').replace(/^\uFEFF/,''));
const u=(await c.query("insert into auth.users (id,email) values (gen_random_uuid(),'t-rate@exemplo.pt') returning id")).rows[0].id;
await c.query("update wallets set saldo_disponivel=1000000 where user_id=$1",[u]);
await c.query("set local role authenticated");
await c.query(`set local request.jwt.claims = '{"sub":"${u}","role":"authenticated"}'`);
const tenta=async(n,f)=>{await c.query('savepoint s');try{await f();await c.query('release s');console.log('PASSOU ',n)}catch(e){await c.query('rollback to s');console.log('barrado',n,'->',e.message)}};
for(let i=1;i<=6;i++) await tenta('dep'+i,()=>c.query("insert into deposits (amount,method) values (20000,'pix')"));
for(let i=1;i<=4;i++) await tenta('saq'+i,()=>c.query("insert into withdrawals (amount,method,destination) values (5000,'pix','x@y')"));
await c.query('rollback');
await c.end();
})().catch(e=>{console.error('FALHA',e.message);process.exitCode=1});

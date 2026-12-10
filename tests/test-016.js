require('dotenv').config({quiet:true, path: require('path').join(__dirname,'..','.env')});
const{Client}=require('pg');
const mk=()=>new Client({host:process.env.PGHOST,port:+(process.env.PGPORT||5432),user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE,ssl: require('../scripts/db-config').ssl});
(async()=>{
const c=mk(); await c.connect(); await c.query('begin');
const u=(await c.query("insert into auth.users (id,email) values (gen_random_uuid(),'t-016@exemplo.pt') returning id")).rows[0].id;
await c.query("insert into public.users (id,ref_code) values ($1,'T016') on conflict do nothing",[u]);
await c.query("insert into wallets (user_id) values ($1) on conflict do nothing",[u]);
await c.query("update wallets set saldo_disponivel=100000 where user_id=$1",[u]);
await c.query("set local role authenticated"); await c.query(`set local request.jwt.claims = '{"sub":"${u}","role":"authenticated"}'`);
const d=(await c.query("insert into deposits (user_id,amount,method) values ($1,50000,'pix') returning id,status",[u])).rows[0];
console.log('insert cliente:', JSON.stringify(d));
for (const [n,qv] of [
 ['update deposits',"update deposits set status='confirmed' where id=$1"],
 ['update withdrawals',"update withdrawals set status='paid' where user_id=$1"],
 ['delete deposits',"delete from deposits where id=$1"],
 ['insert com user_id alheio',"insert into deposits (user_id,amount,method) values ('00000000-0000-0000-0000-000000000000',50000,'pix')"]
]){
  await c.query('savepoint s');
  try{ const r=await c.query(qv,[n.startsWith('insert')?undefined:d.id].filter(Boolean)); console.log('PASSOU ',n, r.rowCount); }
  catch(e){ console.log('barrado ',n,'->',e.message); }
  await c.query('rollback to savepoint s');
}
await c.query('rollback'); await c.end();
})()


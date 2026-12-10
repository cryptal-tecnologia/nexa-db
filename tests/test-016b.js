require('dotenv').config({quiet:true, path: require('path').join(__dirname,'..','.env')});
const{Client}=require('pg');
const mk=()=>new Client({host:process.env.PGHOST,port:+(process.env.PGPORT||5432),user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE,ssl: require('../scripts/db-config').ssl});
(async()=>{
const c=mk(); await c.connect(); await c.query('begin');
const u=(await c.query("insert into auth.users (id,email) values (gen_random_uuid(),'t-fix@exemplo.pt') returning id")).rows[0].id;
const outro=(await c.query("insert into auth.users (id,email) values (gen_random_uuid(),'t-fora@exemplo.pt') returning id")).rows[0].id;
for (const [id,rc] of [[u,'TFIX'],[outro,'TFORA']]){
  await c.query("insert into public.users (id,ref_code) values ($1,$2) on conflict do nothing",[id,rc]);
  await c.query("insert into wallets (user_id) values ($1) on conflict do nothing",[id]);
}
await c.query("set local role authenticated"); await c.query(`set local request.jwt.claims = '{"sub":"${u}","role":"authenticated"}'`);
const r=(await c.query("insert into deposits (user_id,amount,method,status,confirmed_at) values ($1,50000,'pix','paid',now()) returning user_id,status,confirmed_at",[outro])).rows[0];
console.log('devolvido:', JSON.stringify(r));
console.log('user_id reposto para o dono do JWT:', r.user_id===u?'SIM':'NAO');
console.log('status forjado anulado:', r.status==='pending'?'SIM':'NAO');
console.log('confirmed_at limpo:', r.confirmed_at===null?'SIM':'NAO');
await c.query('rollback'); await c.end();
})()


require('dotenv').config({quiet:true, path: require('path').join(__dirname,'..','.env')});
const{Client}=require('pg');
(async()=>{
const c=new Client({host:process.env.PGHOST,port:+(process.env.PGPORT||5432),user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE,ssl: require('../scripts/db-config').ssl});
await c.connect(); await c.query('begin');
const ok=async(n,f)=>{ await c.query('savepoint s'); try{ await f(); console.log('PASSOU ', n); }catch(e){ console.log('barrado ', n, '->', e.message); } await c.query('rollback to savepoint s'); };
const u=(await c.query("insert into auth.users (id,email) values (gen_random_uuid(),'t-rls@exemplo.pt') returning id")).rows[0].id;
await c.query("insert into public.users (id,ref_code) values ($1,'TRLS') on conflict do nothing",[u]);
await c.query("insert into wallets (user_id) values ($1) on conflict do nothing",[u]);
await c.query("update wallets set saldo_disponivel=100000 where user_id=$1",[u]);
const dp=(await c.query("insert into deposits (user_id,amount,method) values ($1,50000,'pix') returning id",[u])).rows[0].id;
const dc=(await c.query("insert into deposits (user_id,amount,method) values ($1,50000,'pix') returning id",[u])).rows[0].id;
await c.query("update deposits set status='confirmed' where id=$1",[dc]);
const wp=(await c.query("insert into withdrawals (user_id,amount,method,destination) values ($1,5000,'pix','a@b.c') returning id",[u])).rows[0].id;
const wproc=(await c.query("insert into withdrawals (user_id,amount,method,destination) values ($1,5000,'pix','a@b.c') returning id",[u])).rows[0].id;
await c.query("update withdrawals set status='processing' where id=$1",[wproc]);
const tx=(await c.query("select id from transactions where user_id=$1 limit 1",[u])).rows[0].id;
await c.query("set local role authenticated");
await c.query(`set local request.jwt.claims = '{"sub":"${u}","role":"authenticated"}'`);
console.log('role=',(await c.query('select current_user')).rows[0],'uid=',(await c.query('select auth.uid()')).rows[0]);
await ok('confirmar deposito pending', ()=>c.query("update deposits set status='confirmed' where id=$1",[dp]));
await ok('estornar deposito confirmed', ()=>c.query("update deposits set status='refunded' where id=$1",[dc]));
await ok('mudar amount do deposito', ()=>c.query("update deposits set amount=999999 where id=$1",[dc]));
await ok('liquidar saque processing', ()=>c.query("update withdrawals set status='paid' where id=$1",[wproc]));
await ok('saltar saque pending->paid', ()=>c.query("update withdrawals set status='paid' where id=$1",[wp]));
await ok('inflar saldo da carteira', ()=>c.query("update wallets set saldo_disponivel=999999999 where user_id=$1",[u]));
await ok('mexer no ledger', ()=>c.query("update transactions set amount=1 where id=$1",[tx]));
await ok('mexer num bonus', ()=>c.query("update bonuses set amount=1 where user_id=$1",[u]));
await ok('sacar sem saldo', ()=>c.query("insert into withdrawals (user_id,amount,method,destination) values ($1,99999999,'pix','a@b.c')",[u]));
await ok('sacar com destino vazio', ()=>c.query("insert into withdrawals (user_id,amount,method,destination) values ($1,5000,'pix','   ')",[u]));
await ok('sacar amount negativo', ()=>c.query("insert into withdrawals (user_id,amount,method,destination) values ($1,-5000,'pix','x')",[u]));
await c.query('rollback'); await c.end();
})()


require('dotenv').config({quiet:true, path: require('path').join(__dirname,'..','.env')});
const{Client}=require('pg');
const mk=()=>new Client({host:process.env.PGHOST,port:+(process.env.PGPORT||5432),user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE,ssl: require('../scripts/db-config').ssl});
const chk=async(c,u)=>{ const b=(await c.query("select saldo_disponivel d,saldo_travado t from wallets where user_id=$1",[u])).rows[0];
  const l=(await c.query("select coalesce(sum(amount) filter (where column_affected='saldo_disponivel'),0)::bigint d, coalesce(sum(amount) filter (where column_affected='saldo_travado'),0)::bigint t from transactions where user_id=$1",[u])).rows[0];
  console.log('  disp',b.d,'trav',b.t,'| ledger disp',l.d,'trav',l.t); const ok=b.d===l.d&&b.t===l.t; console.log(ok?'OK':'DIVERGE'); if(!ok) process.exitCode=1; };
(async()=>{
const c=mk(); await c.connect(); await c.query('begin');
const em='t-flow-'+Date.now()+'@exemplo.pt';
const u=(await c.query("insert into auth.users (id,email) values (gen_random_uuid(),$1) returning id",[em])).rows[0].id;
await c.query("savepoint s"); try{ await c.query("update public.users set ref_code='T'||substr(md5(random()::text),1,12) where id=$1",[u]); }catch(e){ await c.query("rollback to savepoint s"); }
await c.query("insert into wallets (user_id) values ($1) on conflict do nothing",[u]);
const seed=(await c.query("insert into deposits (user_id,amount,method) values ($1,100000,'pix') returning id",[u])).rows[0].id;
const dep=(await c.query("insert into deposits (user_id,amount,method) values ($1,50000,'pix') returning id",[u])).rows[0].id;
await c.query("set local role service_role"); await c.query("set local request.jwt.claims='{}'");
await c.query("update deposits set status='confirmed' where id=$1",[seed]);
console.log('1 confirmar deposito'); await c.query("update deposits set status='confirmed' where id=$1",[dep]); await chk(c,u);
await c.query("update deposit_holds set released=true where user_id=$1",[u]);
console.log('2 inserir saque 5000'); const w=(await c.query("insert into withdrawals (user_id,amount,method,destination) values ($1,5000,'pix','a@b.c') returning id",[u])).rows[0].id; await chk(c,u);
console.log('3 processing'); await c.query("update withdrawals set status='processing' where id=$1",[w]); await chk(c,u);
console.log('4 paid'); await c.query("update withdrawals set status='paid' where id=$1",[w]); await chk(c,u);
console.log('5 refunded'); await c.query("update withdrawals set status='refunded' where id=$1",[w]); await chk(c,u);
await c.query('rollback'); await c.end();
})()


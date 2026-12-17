require('dotenv').config({quiet:true, path: require('path').join(__dirname,'..','.env')});
const{Client}=require('pg');
(async()=>{
const c=new Client({host:process.env.PGHOST,port:+(process.env.PGPORT||5432),user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE,ssl: require('../scripts/db-config').ssl});
await c.connect(); await c.query('begin');
try{
  const u=(await c.query("insert into auth.users (id,email) values (gen_random_uuid(),'t-ledger@exemplo.pt') returning id")).rows[0].id;
  await c.query("insert into public.users (id,ref_code) values ($1,'TLEDG') on conflict do nothing",[u]);
  await c.query("insert into wallets (user_id) values ($1) on conflict do nothing",[u]);
  const d1=(await c.query("insert into deposits (user_id,amount,method) values ($1,100000,'pix') returning id",[u])).rows[0].id;
  await c.query("update deposits set status='confirmed' where id=$1",[d1]);
await c.query("update deposit_holds set released=true where user_id=$1",[u]);
  const w1=(await c.query("insert into withdrawals (user_id,amount,method,destination) values ($1,40000,'pix','x@y.z') returning id",[u])).rows[0].id;
  await c.query("update withdrawals set status='processing' where id=$1",[w1]);
  await c.query("update withdrawals set status='paid' where id=$1",[w1]);
  await c.query("update deposits set status='refunded' where id=$1",[d1]);
  const d2=(await c.query("insert into deposits (user_id,amount,method) values ($1,60000,'pix') returning id",[u])).rows[0].id;
  await c.query("update deposits set status='confirmed' where id=$1",[d2]);
  for (const col of ['saldo_disponivel','saldo_travado']){
    const s=(await c.query("select coalesce(sum(amount),0) s from transactions where user_id=$1 and column_affected=$2",[u,col])).rows[0].s;
    const w=(await c.query("select "+col+" v from wallets where user_id=$1",[u])).rows[0].v;
    console.log(col,'ledger=',s,'carteira=',w, s===w?'OK':'DIVERGE');
  }
  console.log('txs',(await c.query("select type,amount,column_affected from transactions where user_id=$1 order by created_at",[u])).rows.map(r=>`${r.type} ${r.amount} ${r.column_affected}`).join(' | '));
  console.log('dividas',(await c.query("select amount,settled_at from wallet_debt where user_id=$1",[u])).rows);
}catch(e){console.log('ERRO:',e.message);}
await c.query('rollback'); await c.end();
})()


require('dotenv').config({quiet:true, path: require('path').join(__dirname,'..','.env')});
const{Client}=require('pg');
(async()=>{
const c=new Client({host:process.env.PGHOST,port:+(process.env.PGPORT||5432),user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE,ssl: require('../scripts/db-config').ssl});
await c.connect(); await c.query('begin');
const show=async(t,u)=>{
  const w=(await c.query("select saldo_disponivel,saldo_travado from wallets where user_id=$1",[u])).rows[0];
  const d=(await c.query("select amount,settled_at from wallet_debt where user_id=$1 order by created_at",[u])).rows;
  console.log(t,w,'divida=',''+d.map(x=>x.settled_at?`${x.amount}(paga)`:`${x.amount}(aberta)`).join(',')||'nenhuma');
};
try{
  const u=(await c.query("insert into auth.users (id,email) values (gen_random_uuid(),'t-reabre@exemplo.pt') returning id")).rows[0].id;
  await c.query("insert into public.users (id,ref_code) values ($1,'TREAB') on conflict do nothing",[u]);
  await c.query("insert into wallets (user_id) values ($1) on conflict do nothing",[u]);
  const d1=(await c.query("insert into deposits (user_id,amount,method) values ($1,50000,'pix') returning id",[u])).rows[0].id;
  await c.query("update deposits set status='confirmed' where id=$1",[d1]);
await c.query("update deposit_holds set released=true where user_id=$1",[u]);
  const w1=(await c.query("insert into withdrawals (user_id,amount,method,destination) values ($1,50000,'pix','x@y.z') returning id",[u])).rows[0].id;
  await c.query("update withdrawals set status='processing' where id=$1",[w1]);
  await c.query("update withdrawals set status='paid' where id=$1",[w1]);
  await c.query("update deposits set status='refunded' where id=$1",[d1]);
  await show('1 refund dep 50k ',u);
  const d2=(await c.query("insert into deposits (user_id,amount,method) values ($1,50000,'pix') returning id",[u])).rows[0].id;
  await c.query("update deposits set status='confirmed' where id=$1",[d2]);
  await show('2 dep 50k pagou  ',u);
  await c.query("update deposits set status='refunded' where id=$1",[d2]);
  await show('3 refund do 2o   ',u);
  for (const col of ['saldo_disponivel','saldo_travado']){
    const s=(await c.query("select coalesce(sum(amount),0) s from transactions where user_id=$1 and column_affected=$2",[u,col])).rows[0].s;
    const w=(await c.query("select "+col+" v from wallets where user_id=$1",[u])).rows[0].v;
    console.log(col, s===w?'OK':'DIVERGE('+s+'/'+w+')');
  }
}catch(e){console.log('ERRO:',e.message);}
await c.query('rollback'); await c.end();
})()


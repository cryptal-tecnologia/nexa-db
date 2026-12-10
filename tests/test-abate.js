require('dotenv').config({quiet:true, path: require('path').join(__dirname,'..','.env')});
const{Client}=require('pg');
(async()=>{
const c=new Client({host:process.env.PGHOST,port:+(process.env.PGPORT||5432),user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE,ssl: require('../scripts/db-config').ssl});
await c.connect();
await c.query('begin');
const show=async(t,u)=>{
  const w=(await c.query("select saldo_disponivel,saldo_travado from wallets where user_id=$1",[u])).rows[0];
  const d=(await c.query("select amount,settled_at from wallet_debt where user_id=$1 order by created_at",[u])).rows;
  console.log(t, 'wallet=', w, 'divida=', d.map(x=>x.settled_at?`${x.amount}(paga)`:`${x.amount}(aberta)`).join(',')||'nenhuma');
};
try{
  const u=(await c.query("insert into auth.users (id,email) values (gen_random_uuid(),'teste-abate@exemplo.pt') returning id")).rows[0].id;
  await c.query("insert into public.users (id,ref_code) values ($1,'TESTE2') on conflict do nothing",[u]);
  await c.query("insert into wallets (user_id) values ($1) on conflict do nothing",[u]);
  const d1=(await c.query("insert into deposits (user_id,amount,method) values ($1,50000,'pix') returning id",[u])).rows[0].id;
  await c.query("update deposits set status='confirmed' where id=$1",[d1]);
  await show('1 apos 1o dep   ', u);
  await c.query("update wallets set saldo_disponivel=0 where user_id=$1",[u]);
  await c.query("update deposits set status='refunded' where id=$1",[d1]);
  await show('2 apos refund   ', u);
  const d2=(await c.query("insert into deposits (user_id,amount,method) values ($1,30000,'pix') returning id",[u])).rows[0].id;
  await c.query("update deposits set status='confirmed' where id=$1",[d2]);
  await show('3 apos dep 30000', u);
  const d3=(await c.query("insert into deposits (user_id,amount,method) values ($1,50000,'pix') returning id",[u])).rows[0].id;
  await c.query("update deposits set status='confirmed' where id=$1",[d3]);
  await show('4 apos dep 50000', u);
  console.log('txs', (await c.query("select type,amount,balance_after from transactions where user_id=$1 order by created_at",[u])).rows);
  console.log('soma ledger = saldo?', (await c.query("select coalesce(sum(amount),0) s from transactions where user_id=$1 and column_affected='saldo_disponivel'",[u])).rows[0], (await c.query("select saldo_disponivel from wallets where user_id=$1",[u])).rows[0]);
}catch(e){ console.log('ERRO:', e.message); }
await c.query('rollback');
await c.end();
})()


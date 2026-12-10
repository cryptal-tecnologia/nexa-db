require('dotenv').config({quiet:true, path: require('path').join(__dirname,'..','.env')});
const{Client}=require('pg');
(async()=>{
const c=new Client({host:process.env.PGHOST,port:+(process.env.PGPORT||5432),user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE,ssl: require('../scripts/db-config').ssl});
await c.connect();
await c.query('begin');
try{
  const u=(await c.query("insert into auth.users (id,email) values (gen_random_uuid(),'teste-refund@exemplo.pt') returning id")).rows[0].id;
  console.log('uid', u);
  await c.query("insert into public.users (id,ref_code) values ($1,'TESTE1') on conflict (id) do nothing",[u]);
  await c.query("insert into wallets (user_id) values ($1) on conflict (user_id) do nothing",[u]);
  console.log('wallet', (await c.query("select * from wallets where user_id=$1",[u])).rows);
  const d=(await c.query("insert into deposits (user_id,amount,method) values ($1,50000,'pix') returning id,status",[u])).rows[0];
  await c.query("update deposits set status='confirmed' where id=$1",[d.id]);
  console.log('apos confirmar ', (await c.query("select saldo_disponivel,saldo_travado from wallets where user_id=$1",[u])).rows[0]);
  await c.query("update wallets set saldo_disponivel=20000 where user_id=$1",[u]);
  console.log('apos saque tot ', (await c.query("select saldo_disponivel,saldo_travado from wallets where user_id=$1",[u])).rows[0]);
  await c.query("update deposits set status='refunded' where id=$1",[d.id]);
  console.log('apos refund    ', (await c.query("select saldo_disponivel,saldo_travado from wallets where user_id=$1",[u])).rows[0]);
  console.log('dividas        ', (await c.query("select amount,settled_at from wallet_debt where user_id=$1",[u])).rows);
  console.log('txs            ', (await c.query("select type,amount,column_affected from transactions where user_id=$1 order by created_at",[u])).rows);
  try{ await c.query("update deposits set status='confirmed' where id=$1",[d.id]); console.log('re-confirmar: passou (devia bloquear)'); }
  catch(e){ console.log('re-confirmar bloqueado:', e.message); }
}catch(e){ console.log('ERRO:', e.message); }
await c.query('rollback');
await c.end();
})()


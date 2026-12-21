require('dotenv').config({quiet:true, path: require('path').join(__dirname,'..','.env')});
const assert=require('assert/strict');
const{Client}=require('pg');
const SEM_PRIVILEGIO='42501';
const TRANSICAO_INDEVIDA='23514';
const mk=()=>new Client({host:process.env.PGHOST,port:+(process.env.PGPORT||5432),user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE,ssl: require('../scripts/db-config').ssl});
(async()=>{
const c=mk(); let aberta=false;
try{
await c.connect(); await c.query('begin'); aberta=true;
const u=(await c.query("insert into auth.users (id,email) values (gen_random_uuid(),'t-016@exemplo.pt') returning id")).rows[0].id;
await c.query("insert into public.users (id,ref_code) values ($1,'T016') on conflict do nothing",[u]);
await c.query("insert into wallets (user_id) values ($1) on conflict do nothing",[u]);
await c.query("update wallets set saldo_disponivel=100000 where user_id=$1",[u]);
await c.query("set local role authenticated"); await c.query(`set local request.jwt.claims = '{"sub":"${u}","role":"authenticated"}'`);
const d=(await c.query("insert into deposits (user_id,amount,method) values ($1,50000,'pix') returning id,status",[u])).rows[0];
assert.equal(d.status,'pending','deposito do cliente deve nascer pending');
// devolve o SQLSTATE do erro ('ok' quando passa) e sempre desfaz a tentativa
const tenta=async(q,p)=>{await c.query('savepoint s');try{const r=await c.query(q,p||[]);await c.query('release s');return{code:'ok',rows:r.rows}}catch(e){await c.query('rollback to s');return{code:e.code,rows:[]}}};
const exige=async(nome,q,p,esperado)=>{
  const r=await tenta(q,p);
  assert.equal(r.code,esperado,nome+': esperado '+esperado+', veio '+r.code);
  console.log('OK    '+nome+' -> '+r.code);
  return r;
};
await exige('insert do cliente com colunas permitidas',"insert into deposits (user_id,amount,method) values ($1,50000,'pix')",[u],'ok');
// status tem grant de coluna (001), mas o trigger so aceita transicao pelo backend (016/F-03)
await exige('update deposits de status barrado pelo trigger',"update deposits set status='confirmed' where id=$1",[d.id],TRANSICAO_INDEVIDA);
await exige('update withdrawals de status barrado pelo trigger',"update withdrawals set status='paid' where user_id=$1",[u],TRANSICAO_INDEVIDA);
await exige('update withdrawals fora de status negado (sem grant de coluna)',"update withdrawals set destination='z@y' where user_id=$1",[u],SEM_PRIVILEGIO);
await exige('delete deposits negado (sem grant de tabela)',"delete from deposits where id=$1",[d.id],SEM_PRIVILEGIO);
const alheio=await exige('insert com user_id de terceiro',"insert into deposits (user_id,amount,method) values ('00000000-0000-0000-0000-000000000000',50000,'pix') returning user_id",[],'ok');
assert.equal(alheio.rows[0].user_id,u,'user_id de terceiro deve ser reposto pelo dono do JWT');
console.log('OK    user_id de terceiro reposto pelo dono do JWT');
console.log('PASS');
}catch(e){
console.error('FALHA',e.message); process.exitCode=1;
}finally{
if(aberta){ try{ await c.query('rollback'); }catch(_){} }
try{ await c.end(); }catch(_){}
}
})();

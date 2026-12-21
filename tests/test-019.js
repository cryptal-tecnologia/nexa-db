require('dotenv').config({quiet:true, path: require('path').join(__dirname,'..','.env')});
const assert=require('assert/strict');
const fs=require('fs');
const{Client}=require('pg');
const RATE='23514';
(async()=>{
const c=new Client({host:process.env.PGHOST,port:+(process.env.PGPORT||5432),user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE,ssl: require('../scripts/db-config').ssl});
let aberta=false;
try{
await c.connect(); await c.query('begin'); aberta=true;
await c.query(fs.readFileSync(__dirname+'/../migrations/019_rate_limit.sql','utf8').replace(/^\uFEFF/,''));
const u=(await c.query("insert into auth.users (id,email) values (gen_random_uuid(),'t-rate@exemplo.pt') returning id")).rows[0].id;
await c.query("update wallets set saldo_disponivel=1000000 where user_id=$1",[u]);
await c.query("set local role authenticated");
await c.query(`set local request.jwt.claims = '{"sub":"${u}","role":"authenticated"}'`);
// devolve o SQLSTATE do erro ('ok' quando passa) e sempre desfaz a tentativa
const tenta=async(f)=>{await c.query('savepoint s');try{await f();await c.query('release s');return 'ok'}catch(e){await c.query('rollback to s');return e.code}};
for(let i=1;i<=6;i++){
  const r=await tenta(()=>c.query("insert into deposits (amount,method) values (20000,'pix')"));
  assert.equal(r, i<=5?'ok':RATE, 'deposito '+i+' deveria ser '+(i<=5?'aceito':'barrado (23514)')+', veio '+r);
  console.log('OK    deposito '+i+' -> '+r);
}
for(let i=1;i<=4;i++){
  const r=await tenta(()=>c.query("insert into withdrawals (amount,method,destination) values (5000,'pix','x@y')"));
  assert.equal(r, i<=3?'ok':RATE, 'saque '+i+' deveria ser '+(i<=3?'aceito':'barrado (23514)')+', veio '+r);
  console.log('OK    saque '+i+' -> '+r);
}
console.log('PASS');
}catch(e){
console.error('FALHA', e.message); process.exitCode=1;
}finally{
if(aberta){ try{ await c.query('rollback'); }catch(_){} }
try{ await c.end(); }catch(_){}
}
})();

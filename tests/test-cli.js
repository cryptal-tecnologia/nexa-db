require('dotenv').config({quiet:true, path: require('path').join(__dirname,'..','.env')});
const{Client}=require('pg');
const mk=()=>new Client({host:process.env.PGHOST,port:+(process.env.PGPORT||5432),user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE,ssl: require('../scripts/db-config').ssl});
(async()=>{
const c=mk(); await c.connect(); await c.query('begin');
const ok=async(n,f)=>{ await c.query('savepoint s'); try{ const r=await f(); console.log('PASSOU ',n, r&&r.rows&&r.rows[0]?JSON.stringify(r.rows[0]):''); }catch(e){ console.log('barrado ',n,'->',e.message); } await c.query('rollback to savepoint s'); };
const u=(await c.query("insert into auth.users (id,email) values (gen_random_uuid(),'t-cli@exemplo.pt') returning id")).rows[0].id;
const outro=(await c.query("insert into auth.users (id,email) values (gen_random_uuid(),'t-outro@exemplo.pt') returning id")).rows[0].id;
for (const [id,rc] of [[u,'TCLI'],[outro,'TOUT']]){
  await c.query("insert into public.users (id,ref_code) values ($1,$2) on conflict do nothing",[id,rc]);
  await c.query("insert into wallets (user_id) values ($1) on conflict do nothing",[id]);
}
await c.query("update wallets set saldo_disponivel=100000 where user_id=$1",[u]);
const cli=async()=>{ await c.query("set local role authenticated"); await c.query(`set local request.jwt.claims = '{"sub":"${u}","role":"authenticated"}'`); };
const svc=async()=>{ await c.query("set local role service_role"); await c.query("set local request.jwt.claims = '{}'"); };

await cli();
const dep=(await c.query("insert into deposits (user_id,amount,method) values ($1,50000,'PIX') returning id,user_id,status,amount,method",[outro])).rows[0];
console.log('dep criado:', JSON.stringify(dep), dep.user_id===u?'user_id forcado OK':'user_id ERRADO');
await ok('insert com status forged paid', ()=>c.query("insert into deposits (user_id,amount,method,status) values ($1,50000,'pix','paid') returning status",[u]));
await ok('insert abaixo do minimo', ()=>c.query("insert into deposits (user_id,amount,method) values ($1,10,'pix') returning id",[u]));
await ok('insert metodo invalido', ()=>c.query("insert into deposits (user_id,amount,method) values ($1,50000,'boleto') returning id",[u]));
await ok('sacar sem saldo', ()=>c.query("insert into withdrawals (user_id,amount,method,destination) values ($1,99999999,'pix','a@b.c') returning id",[u]));
await ok('sacar destino vazio', ()=>c.query("insert into withdrawals (user_id,amount,method,destination) values ($1,5000,'pix','   ') returning id",[u]));
const w=(await c.query("insert into withdrawals (user_id,amount,method,destination) values ($1,5000,'pix','  a@b.c  ') returning id,status,destination",[u])).rows[0];
console.log('saque criado:', JSON.stringify(w), w.status==='pending'?'status pending OK':'status ERRADO');
await ok('cliente muda status do dep', ()=>c.query("update deposits set status='confirmed' where id=$1 returning status",[dep.id]));
await ok('cliente muda status do saque', ()=>c.query("update withdrawals set status='paid' where id=$1 returning status",[w.id]));
await ok('cliente mexe em transacoes', ()=>c.query("update transactions set amount=1 where user_id=$1 returning id",[u]));
await ok('cliente mexe em bonuses', ()=>c.query("update bonuses set amount=1 where user_id=$1 returning id",[u]));
await ok('cliente mexe na carteira', ()=>c.query("update wallets set saldo_disponivel=1 where user_id=$1 returning saldo_disponivel",[u]));

await svc();
await ok('backend confirma dep', ()=>c.query("update deposits set status='confirmed' where id=$1 returning status",[dep.id]));
await ok('backend salta pending->paid saque', ()=>c.query("update withdrawals set status='paid' where id=$1 returning status",[w.id]));
await ok('backend processing', ()=>c.query("update withdrawals set status='processing' where id=$1 returning status",[w.id]));
await ok('backend paid', ()=>c.query("update withdrawals set status='paid' where id=$1 returning status",[w.id]));
await ok('backend muda amount', ()=>c.query("update deposits set amount=7 where id=$1 returning id",[dep.id]));
await ok('backend muda user_id', ()=>c.query("update deposits set user_id=$2 where id=$1 returning id",[dep.id,outro]));

await cli();
await ok('cliente le dep de outro', ()=>c.query("select count(*) n from deposits where user_id=$1",[outro]));
const v=await c.query("select count(*) n from wallet_debt").then(r=>r.rows[0]).catch(e=>({code:e.code}));
console.log('cliente ve wallet_debt linhas:', JSON.stringify(v));
await c.query('rollback'); await c.end();
})()


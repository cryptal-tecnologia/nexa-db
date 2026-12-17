require('dotenv').config({quiet:true, path: require('path').join(__dirname,'..','.env')});
const{Client}=require('pg');
const mk=()=>new Client({host:process.env.PGHOST,port:+(process.env.PGPORT||5432),user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE,ssl: require('../scripts/db-config').ssl});
(async()=>{
const c=mk(); await c.connect(); await c.query('begin');
const falha=async(n,f)=>{ await c.query('savepoint s'); try{ await f(); console.log('FALHOU',n,'(passou)'); process.exitCode=1; }catch(e){ const ok=/valor em operacao/.test(e.message); console.log(ok?'barrado ':'FALHOU ',n,'->',e.message); if(!ok) process.exitCode=1; } await c.query('rollback to savepoint s'); };
try{
const u=(await c.query("insert into auth.users (id,email) values (gen_random_uuid(),'t-hold@exemplo.pt') returning id")).rows[0].id;
await c.query("insert into public.users (id,ref_code) values ($1,'THOLD') on conflict do nothing",[u]);
await c.query("insert into wallets (user_id) values ($1) on conflict do nothing",[u]);
await c.query("update settings set value=30 where key='hold_days'");
const d=(await c.query("insert into deposits (user_id,amount,method) values ($1,50000,'pix') returning id",[u])).rows[0].id;
await c.query("update deposits set status='confirmed' where id=$1",[d]);
const h=(await c.query("select amount,released,extract(day from release_at-now())::int dias from deposit_holds where deposit_id=$1",[d])).rows[0];
console.log('hold criado', h, h && h.amount==='50000' && h.released===false && h.dias>=29 ? 'OK':'FALHOU');
if(!(h && h.amount==='50000' && h.released===false && h.dias>=29)) process.exitCode=1;
await falha('sacar tudo com hold ativo', ()=>c.query("insert into withdrawals (user_id,amount,method,destination) values ($1,50000,'pix','x@y.z')",[u]));
await falha('sacar 5000 com hold ativo', ()=>c.query("insert into withdrawals (user_id,amount,method,destination) values ($1,5000,'pix','x@y.z')",[u]));
await c.query("update deposit_holds set released=true where deposit_id=$1",[d]);
const prevT=Number((await c.query("select saldo_travado t from wallets where user_id=$1",[u])).rows[0].t);
const w=(await c.query("insert into withdrawals (user_id,amount,method,destination) values ($1,5000,'pix','x@y.z') returning id",[u])).rows[0].id;
const b=(await c.query("select saldo_disponivel d,saldo_travado t from wallets where user_id=$1",[u])).rows[0];
const esperado=prevT+5000;
console.log('apos liberar, saque 5000', b, 'travado esperado', esperado, b.d==='45000'&&Number(b.t)===esperado?'OK':'FALHOU');
if(!(b.d==='45000'&&Number(b.t)===esperado)) process.exitCode=1;
await c.query("update deposits set status='refunded' where id=$1",[d]);
const h2=(await c.query("select count(*)::int n from deposit_holds where deposit_id=$1",[d])).rows[0].n;
console.log('hold removido no estorno', h2===0?'OK':'FALHOU'); if(h2!==0) process.exitCode=1;
}catch(e){ console.log('ERRO:',e.message); process.exitCode=1; }
await c.query('rollback'); await c.end();
})()

require('dotenv').config({quiet:true, path: require('path').join(__dirname,'..','.env')});
const{Client}=require('pg');
const mk=()=>new Client({host:process.env.PGHOST,port:+(process.env.PGPORT||5432),user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE,ssl: require('../scripts/db-config').ssl});
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const falhas=[];
const conf=(nome,ok,detalhe)=>{ console.log((ok?'ok   ':'FALHA')+' '+nome+(detalhe?' '+JSON.stringify(detalhe):'')); if(!ok) falhas.push(nome); };
(async()=>{
const c=mk(); await c.connect(); await c.query('begin');
const em='t-conc-'+Date.now()+'@exemplo.pt';
const u=(await c.query("insert into auth.users (id,email) values (gen_random_uuid(),$1) returning id",[em])).rows[0].id;
await c.query("insert into public.users (id,ref_code) values ($1,upper('T'||substr(md5(random()::text),1,12))) on conflict do nothing",[u]);
await c.query("insert into wallets (user_id) values ($1) on conflict do nothing",[u]);
const d1=(await c.query("insert into deposits (user_id,amount,method) values ($1,50000,'pix') returning id",[u])).rows[0].id;
await c.query("update deposits set status='confirmed' where id=$1",[d1]);
await c.query("update deposit_holds set released=true where user_id=$1",[u]);
const w1=(await c.query("insert into withdrawals (user_id,amount,method,destination) values ($1,50000,'pix','x@y.z') returning id",[u])).rows[0].id;
await c.query("update withdrawals set status='processing' where id=$1",[w1]);
await c.query("update withdrawals set status='paid' where id=$1",[w1]);
await c.query("update deposits set status='refunded' where id=$1",[d1]);
const d2=(await c.query("insert into deposits (user_id,amount,method) values ($1,50000,'pix') returning id",[u])).rows[0].id;
await c.query("update deposits set status='confirmed' where id=$1",[d2]);
await c.query('commit'); await c.end();

const a=mk(), b=mk(); await a.connect(); await b.connect();
await a.query('begin'); await b.query('begin');
await a.query("update deposits set status='refunded' where id=$1",[d2]);
const pb=b.query("update deposits set status='refunded' where id=$1",[d2]).then(()=>'ok',e=>e.message);
await sleep(300);
let ea=null;
try{ await a.query('commit'); }catch(e){ ea=e.message; await a.query('rollback'); }
const eb=await pb;
try{ await b.query('commit'); }catch(e){ await b.query('rollback'); }
const c2=mk(); await c2.connect();
console.log('A:', ea||'commit ok');
console.log('B:', eb);
conf('corrida concluida', ea===null || eb==='ok');
const dv=(await c2.query("select deposit_id,amount from wallet_debt where user_id=$1 and settled_at is null",[u])).rows;
const st=(await c2.query("select status from deposits where id=$1",[d2])).rows[0].status;
console.log('dividas abertas', dv);
console.log('status dep', st);
conf('deposito ficou refunded', st==='refunded');
conf('divida aberta unica de 50000', dv.length===1 && Number(dv[0].amount)===50000);

// limpeza: o teste nao pode deixar residuo em producao
await c2.query("delete from wallet_debt where user_id=$1",[u]);
await c2.query("delete from public.users where id=$1",[u]);
await c2.query("delete from auth.users where id=$1",[u]);
const r=(await c2.query("select (select count(*) from auth.users where email like 't-conc%') as usuarios, (select count(*) from public.users where email like 't-conc%') as publicos, (select count(*) from wallet_debt where user_id=$1) as dividas, (select count(*) from wallets where user_id=$1) as carteiras, (select count(*) from deposits where user_id=$1) as depositos, (select count(*) from withdrawals where user_id=$1) as saques",[u])).rows[0];
console.log('residuo apos limpeza', r);
conf('conta removida', r.usuarios==='0' && r.publicos==='0');
conf('sem divida', r.dividas==='0');
conf('sem carteira', r.carteiras==='0');
conf('sem deposito', r.depositos==='0');
conf('sem saque', r.saques==='0');
await c2.end(); await a.end(); await b.end();
console.log(falhas.length?'FALHAS '+falhas.length+': '+falhas.join(', '):'FALHAS 0');
process.exitCode = falhas.length ? 1 : 0;
})().catch(e=>{ console.error('ERRO', e.message); process.exitCode=1; });
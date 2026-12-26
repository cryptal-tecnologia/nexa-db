require('dotenv').config({quiet:true, path: require('path').join(__dirname,'..','.env')});
const assert=require('assert/strict');
const{Client}=require('pg');
(async()=>{
const c=new Client({host:process.env.PGHOST,port:+(process.env.PGPORT||5432),user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE,ssl: require('../scripts/db-config').ssl});
let aberta=false;
try{
await c.connect(); await c.query('begin'); aberta=true;
const u=(await c.query("insert into auth.users (id,email) values (gen_random_uuid(),'t-svc@exemplo.pt') returning id")).rows[0].id;
// service_role sem claim de sessao tem auth.uid() nulo, logo o checa_rate dispensa o limite
await c.query("set local role service_role");
let ok=0,erro=0;
for(let i=1;i<=10;i++){
  try{await c.query("insert into deposits (user_id,amount,method) values ($1,20000,'pix')",[u]);ok++}
  catch(e){erro++;console.log('barrado',i,e.message)}
}
assert.equal(ok,10,'service_role deveria inserir os 10 depositos sem barreira de rate');
assert.equal(erro,0,'service_role nao deveria ser barrado pelo checa_rate');
const n=Number((await c.query("select count(*)::int as n from deposits where user_id=$1",[u])).rows[0].n);
assert.equal(n,10,'os 10 depositos deveriam estar gravados na tabela');
console.log('OK    service_role: 10 inseridos, 0 barrados, 10 gravados');
console.log('PASS');
}catch(e){
console.error('FALHA', e.message); process.exitCode=1;
}finally{
if(aberta){ try{ await c.query('rollback'); }catch(_){} }
try{ await c.end(); }catch(_){}
}
})();
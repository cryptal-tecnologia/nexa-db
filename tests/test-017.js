require('dotenv').config({quiet:true, path: require('path').join(__dirname,'..','.env')});
const assert=require('assert/strict');
const{Client}=require('pg');
const SEM_PRIVILEGIO='42501';
const CPF_INVALIDO='23514';
const mk=()=>new Client({host:process.env.PGHOST,port:+(process.env.PGPORT||5432),user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE,ssl: require('../scripts/db-config').ssl});
(async()=>{
const c=mk(); let aberta=false;
try{
await c.connect(); await c.query('begin'); aberta=true;
const u=(await c.query("insert into auth.users (id,email) values (gen_random_uuid(),'t-perfil@exemplo.pt') returning id")).rows[0].id;
const outro=(await c.query("insert into auth.users (id,email) values (gen_random_uuid(),'t-outro2@exemplo.pt') returning id")).rows[0].id;
const criados=(await c.query("select ref_code from users where id in ($1,$2)",[u,outro])).rows;
assert.equal(criados.length,2,'o trigger de cadastro deve criar os dois perfis');
assert.ok(criados.every(r=>/^[0-9A-F]{20}$/.test(r.ref_code)),'ref_code do trigger deve ter 20 caracteres em caixa alta');
console.log('OK    trigger de cadastro criou ref_code nos dois perfis');
await c.query("update users set email='a@x.pt' where id=$1",[u]);
await c.query("update users set email='b@x.pt' where id=$1",[outro]);
await c.query("set local role authenticated"); await c.query(`set local request.jwt.claims = '{"sub":"${u}","role":"authenticated"}'`);
// devolve o SQLSTATE do erro ('ok' quando passa) e sempre desfaz a tentativa
const tenta=async(q,p)=>{await c.query('savepoint s');try{const r=await c.query(q,p||[]);await c.query('release s');return{code:'ok',rows:r.rows}}catch(e){await c.query('rollback to s');return{code:e.code,rows:[]}}};
const exige=async(nome,q,p,esperado)=>{
  const r=await tenta(q,p);
  assert.equal(r.code,esperado,nome+': esperado '+esperado+', veio '+r.code);
  console.log('OK    '+nome+' -> '+r.code);
  return r;
};
// F-04: email saiu do grant de coluna; a troca passa pela function email-codigo (service_role)
const email=await exige('email proprio negado ao cliente',"update users set email='novo@exemplo.pt' where id=$1",[u],SEM_PRIVILEGIO);
assert.equal(email.rows.length,0,'update barrado nao devolve linha');
await exige('pix_key propria aceita',"update users set pix_key='chave@x.pt' where id=$1",[u],'ok');
await exige('nome e phone do perfil aceitos',"update users set nome='Fulano', phone='11999998888' where id=$1",[u],'ok');
await exige('cpf com digito errado barrado',"update users set cpf='12345678900' where id=$1",[u],CPF_INVALIDO);
await exige('cpf valido aceito',"update users set cpf='12345678909' where id=$1",[u],'ok');
await exige('ref_code sem privilegio de coluna',"update users set ref_code='NOVO' where id=$1",[u],SEM_PRIVILEGIO);
await exige('created_at sem privilegio de coluna',"update users set created_at=now() where id=$1",[u],SEM_PRIVILEGIO);
await exige('asaas_customer_id sem privilegio de coluna',"update users set asaas_customer_id='cus_1' where id=$1",[u],SEM_PRIVILEGIO);
await exige('id sem privilegio de coluna',"update users set id=gen_random_uuid() where id=$1",[u],SEM_PRIVILEGIO);
const alheio=await exige('update no perfil de outro (mesmo com JWT proprio)',"update users set pix_key='rapto@x.pt' where id=$1 returning id",[outro],'ok');
assert.equal(alheio.rows.length,0,'a policy de linha so alcanca o dono do JWT');
console.log('OK    perfil alheio intocado pela sessao do outro usuario');
await exige('insert users barrado',"insert into users (id,ref_code) values (gen_random_uuid(),'TNEW')",[],SEM_PRIVILEGIO);
await exige('delete users barrado',"delete from users where id=$1",[u],SEM_PRIVILEGIO);
await c.query('reset role');
const emailB=(await c.query("select email from users where id=$1",[outro])).rows[0].email;
assert.equal(emailB,'b@x.pt','email de outro nao deve ser alterado pela sessao do usuario');
console.log('OK    email de outro segue b@x.pt');
console.log('PASS');
}catch(e){
console.error('FALHA',e.message); process.exitCode=1;
}finally{
if(aberta){ try{ await c.query('rollback'); }catch(_){} }
try{ await c.end(); }catch(_){}
}
})();

require('dotenv').config({quiet:true, path: require('path').join(__dirname,'..','.env')});
const{Client}=require('pg');
const mk=()=>new Client({host:process.env.PGHOST,port:+(process.env.PGPORT||5432),user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE,ssl: require('../scripts/db-config').ssl});
(async()=>{
const c=mk(); await c.connect(); await c.query('begin');
const u=(await c.query("insert into auth.users (id,email) values (gen_random_uuid(),'t-perfil@exemplo.pt') returning id")).rows[0].id;
const outro=(await c.query("insert into auth.users (id,email) values (gen_random_uuid(),'t-outro2@exemplo.pt') returning id")).rows[0].id;
console.log('criado pelo trigger:', JSON.stringify((await c.query("select ref_code,email from users where id in ($1,$2) order by ref_code",[u,outro])).rows));
await c.query("update users set email='a@x.pt' where id=$1",[u]);
await c.query("update users set email='b@x.pt' where id=$1",[outro]);
await c.query("set local role authenticated"); await c.query(`set local request.jwt.claims = '{"sub":"${u}","role":"authenticated"}'`);
const t=async(n,q,p)=>{ await c.query('savepoint s'); try{ const r=await c.query(q,p||[]); console.log('PASSOU ',n,'rows='+r.rowCount, JSON.stringify(r.rows[0]||{})); }catch(e){ console.log('barrado ',n,'->',e.message); } await c.query('rollback to savepoint s'); };
await t('email proprio',"update users set email='  NOVO@Exemplo.PT  ' where id=$1 returning email",[u]);
await t('pix_key propria',"update users set pix_key='chave@x.pt' where id=$1",[u]);
await t('cpf proprio',"update users set cpf='12345678901' where id=$1",[u]);
await t('ref_code',"update users set ref_code='NOVO' where id=$1",[u]);
await t('created_at',"update users set created_at=now() where id=$1",[u]);
await t('asaas_customer_id',"update users set asaas_customer_id='cus_1' where id=$1",[u]);
await t('id',"update users set id=gen_random_uuid() where id=$1",[u]);
await t('email de outro',"update users set email='rapto@x.pt' where id=$1 returning email",[outro]);
await t('insert users',"insert into users (id,ref_code) values (gen_random_uuid(),'TNEW')");
await t('delete users',"delete from users where id=$1",[u]);
console.log('email de outro depois:', JSON.stringify((await c.query("select email from users where id=$1",[outro])).rows[0]));
await c.query('rollback'); await c.end();
})()


require('dotenv').config({quiet:true, path: require('path').join(__dirname,'..','.env')});
const{Client}=require('pg');
(async()=>{
const c=new Client({host:process.env.PGHOST,port:+(process.env.PGPORT||5432),user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE,ssl: require('../scripts/db-config').ssl});
await c.connect(); await c.query('begin');
const u=(await c.query("insert into auth.users (id,email) values (gen_random_uuid(),'t-svc@exemplo.pt') returning id")).rows[0].id;
await c.query("set local role service_role");
let ok=0,erro=0;
for(let i=1;i<=10;i++){try{await c.query("insert into deposits (user_id,amount,method) values ($1,20000,'pix')",[u]);ok++}catch(e){erro++;console.log('barrado',i,e.message)}}
console.log('service_role: inseridos',ok,'barrados',erro);
await c.query('rollback'); await c.end();
})().catch(e=>{console.error('FALHA',e.message);process.exitCode=1});

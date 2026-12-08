require('dotenv').config();
const fs=require('fs');
const{Client}=require('pg');
(async()=>{
fs.mkdirSync('_snap',{recursive:true});
const c=new Client({host:process.env.PGHOST,port:+(process.env.PGPORT||5432),user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE,ssl:{rejectUnauthorized:false}});
await c.connect();
const q=async s=>(await c.query(s)).rows;
const tabs=(await q("select tablename from pg_tables where schemaname='public' order by 1")).map(r=>r.tablename);
const data={};
for(const t of tabs)data[t]=await q('select * from public."'+t+'"');
fs.writeFileSync('_snap/data.json',JSON.stringify(data,null,1));
const cols=await q("select table_name,column_name,data_type,is_nullable,column_default from information_schema.columns where table_schema='public' order by 1,ordinal_position");
const cons=await q("select conrelid::regclass::text t,conname,pg_get_constraintdef(oid) d from pg_constraint where connamespace='public'::regnamespace");
const idx=await q("select indexname,indexdef from pg_indexes where schemaname='public'");
const trg=await q("select tgrelid::regclass::text t,tgname,pg_get_triggerdef(oid) d from pg_trigger where not tgisinternal");
const fn=await q("select proname,pg_get_functiondef(oid) d from pg_proc where pronamespace='public'::regnamespace");
const vw=await q("select viewname,definition from pg_views where schemaname='public'");
const out=[
...tabs.map(t=>'TABLE '+t+' ['+data[t].length+']'),
...cols.map(r=>['COL',r.table_name,r.column_name,r.data_type,r.is_nullable,r.column_default||''].join('|')),
...cons.map(r=>['PK',r.t,r.conname,r.d].join('|')),
...idx.map(r=>'IDX '+r.indexdef),
...trg.map(r=>['TRG',r.t,r.tgname,r.d].join('|')),
...fn.map(r=>'FN '+r.proname+'\n'+r.d),
...vw.map(r=>'VW '+r.viewname+'\n'+r.definition)
];
fs.writeFileSync('_snap/schema.txt',out.join('\n'));
console.log('OK tab='+tabs.length+' linhas='+tabs.reduce((a,t)=>a+data[t].length,0));
await c.end();
})().catch(e=>{console.error('ERRO:',e.message);process.exit(1)});

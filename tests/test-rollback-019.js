require('dotenv').config({quiet:true, path: require('path').join(__dirname,'..','.env')});
const fs=require('fs');
const{Client}=require('pg');
const R=(f)=>fs.readFileSync(__dirname+'/../migrations/'+f,'utf8').replace(/^\uFEFF/,'');
(async()=>{
const c=new Client({host:process.env.PGHOST,port:+(process.env.PGPORT||5432),user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE,ssl: require('../scripts/db-config').ssl});
await c.connect(); await c.query('begin');
const q=async(s,a)=> (await c.query(s,a)).rows;
const chk=async(n,cond)=>{const ok=await cond(); console.log(ok?'OK  ':'FALHA',n); if(!ok) process.exitCode=1};

await c.query(R('rollback_015_019.sql'));
console.log('--- estado anterior (015..019 desfeitas) ---');
await chk('sem trigger de rate', async()=>(await q("select 1 from pg_trigger where tgname in ('deposits_rate','withdrawals_rate')")).length===0);
await chk('sem funcao checa_rate', async()=>(await q("select 1 from pg_proc where proname='checa_rate'")).length===0);
await chk('sem settings de rate', async()=>(await q("select 1 from settings where key like 'rate_%'")).length===0);
await chk('sem idx_withdrawals_user', async()=>(await q("select 1 from pg_indexes where indexname='idx_withdrawals_user'")).length===0);
await chk('idx_deposits_user da 001 preservado', async()=>(await q("select indexdef from pg_indexes where schemaname='public' and indexname='idx_deposits_user'")).some(r=>/\(user_id, created_at desc\)$/i.test(r.indexdef)));
await chk('authenticated sem insert/update direto', async()=>(await q("select has_table_privilege('authenticated','public.deposits','INSERT') i, has_table_privilege('authenticated','public.withdrawals','INSERT') w, has_column_privilege('authenticated','public.deposits','status','UPDATE') u")).every(r=>!r.i&&!r.w&&r.u));
await chk('policies de update restauradas', async()=>(await q("select 1 from pg_policies where policyname in ('deposits_self_update','withdrawals_self_update')")).length===2);
await chk('anon recupera acesso', async()=>(await q("select has_table_privilege('anon','public.wallet_debt','SELECT') a, has_table_privilege('anon','public.schema_migrations','SELECT') b")).every(r=>r.a&&r.b));
await chk('bonus sem execute para service_role', async()=>(await q("select has_function_privilege('service_role','public.liberar_bonus_vencidos()','EXECUTE') x")).every(r=>!r.x));
await chk('versoes 015..019 removidas', async()=>(await q("select 1 from schema_migrations where version ~ '^(015|016|017|018|019)'")).length===0);

// simula migrations pendentes: remove o que o run.js registaria
await c.query("delete from schema_migrations where version in ('015_cliente_cria','016_sem_update_cliente','017_valida_permissoes','018_liberar_bonus_guard','019_rate_limit')");
await c.query("insert into schema_migrations(version) values ('018_liberar_bonus_guard'),('019_rate_limit')");

console.log('--- reaplicando 015..019 ---');
await c.query(R('015_cliente_cria.sql'));
await c.query(R('016_sem_update_cliente.sql'));
await c.query(R('017_valida_permissoes.sql'));
await c.query(R('018_liberar_bonus_guard.sql'));
await c.query(R('019_rate_limit.sql'));
await chk('017 passou (permissoes finais)', async()=>(await q("select has_table_privilege('authenticated','public.deposits','INSERT') i, has_table_privilege('authenticated','public.deposits','UPDATE') u")).every(r=>r.i&&!r.u));
await chk('trigger de rate de volta', async()=>(await q("select 1 from pg_trigger where tgname in ('deposits_rate','withdrawals_rate')")).length===2);
await chk('idx_deposits_user da 001 continua presente', async()=>(await q("select 1 from pg_indexes where schemaname='public' and indexname='idx_deposits_user'")).length===1);
await chk('idx_withdrawals_user da 019 reaplicado', async()=>(await q("select indexdef from pg_indexes where schemaname='public' and indexname='idx_withdrawals_user'")).some(r=>/\(user_id, requested_at desc\)$/i.test(r.indexdef)));

await c.query(R('099_validate.sql'));
await c.query('rollback'); await c.end();
})().catch(e=>{console.error('FALHA',e.message);process.exitCode=1});

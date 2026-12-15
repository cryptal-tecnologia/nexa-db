require('dotenv').config({quiet:true, path: require('path').join(__dirname,'..','.env')});
const fs=require('fs');
const{Client}=require('pg');
const R=(f)=>fs.readFileSync(__dirname+'/../migrations/'+f,'utf8').replace(/^\uFEFF/,'');
(async()=>{
const c=new Client({host:process.env.PGHOST,port:+(process.env.PGPORT||5432),user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE,ssl: require('../scripts/db-config').ssl});
await c.connect(); await c.query('begin');
const q=async(s,a)=> (await c.query(s,a)).rows;
const chk=async(n,cond)=>{const ok=await cond(); console.log(ok?'OK  ':'FALHA',n); if(!ok) process.exitCode=1};

console.log('--- desfazendo 021..025 ---');
await c.query(R('rollback_025.sql'));
await c.query(R('rollback_021.sql'));
await chk('tabela cron_failure_alerts_021 removida', async()=>(await q("select 1 from pg_class where relname='cron_failure_alerts_021' and relkind='r'")).length===0);
await chk('verify_cron_failures_021 removida', async()=>(await q("select 1 from pg_proc where proname='verify_cron_failures_021'")).length===0);
await chk('dead_cron_alert_022 removida', async()=>(await q("select 1 from pg_proc where proname='dead_cron_alert_022'")).length===0);
await chk('coluna dead_at nao existe mais', async()=>(await q("select 1 from information_schema.columns where table_name='cron_failure_alerts_021' and column_name='dead_at'")).length===0);
await chk('job de verificacao desagendado', async()=>(await q("select 1 from cron.job where jobname='cryptal-cron-failure-check'")).length===0);
await chk('claim/ack sobrevivem ao rollback_021 (tabela recriada depois)', async()=>(await q("select 1 from pg_proc where proname in ('claim_cron_alerts_022','ack_cron_alert_022')")).length===2);

// simula migrations pendentes
await c.query("delete from schema_migrations where version like '02%'");
await c.query("insert into schema_migrations(version) values ('020_anterior')");

console.log('--- reaplicando 021..025 ---');
await c.query(R('021_cron_failure_alerts.sql'));
await c.query(R('022_cron_alert_notify_state.sql'));
await c.query(R('023_cron_alert_prune_guard.sql'));
await c.query(R('024_claim_ack_alertas.sql'));
await c.query(R('025_cron_alert_dead_state.sql'));

await chk('tabela de volta com rls', async()=>(await q("select relrowsecurity from pg_class where relname='cron_failure_alerts_021'")).every(r=>r.relrowsecurity));
await chk('colunas notified_at/notify_attempts/dead_at presentes', async()=>(await q("select column_name from information_schema.columns where table_name='cron_failure_alerts_021' and column_name in ('notified_at','notify_attempts','dead_at')")).length===3);
await chk('indice _025 com filtro dead_at is null', async()=>(await q("select indexdef from pg_indexes where schemaname='public' and indexname='idx_cron_failure_alerts_pending_025'")).some(r=>/dead_at IS NULL/i.test(r.indexdef)&&/notified_at IS NULL/i.test(r.indexdef)));
await chk('indice _022 removido pela 025', async()=>(await q("select 1 from pg_indexes where schemaname='public' and indexname='idx_cron_failure_alerts_pending_022'")).length===0);
await chk('indice started_021 preservado', async()=>(await q("select 1 from pg_indexes where schemaname='public' and indexname='idx_cron_failure_alerts_started_021'")).length===1);
await chk('verify_cron_failures_021 recriada', async()=>(await q("select 1 from pg_proc where proname='verify_cron_failures_021'")).length===1);
await chk('dead_cron_alert_022 recriada', async()=>(await q("select 1 from pg_proc where proname='dead_cron_alert_022'")).length===1);
await chk('claim exige dead_at is null', async()=>(await q("select prosrc from pg_proc where proname='claim_cron_alerts_022'")).some(r=>/dead_at is null/i.test(r.prosrc)));
await chk('service_role executa claim/ack/dead', async()=>(await q("select has_function_privilege('service_role','public.claim_cron_alerts_022(int)','EXECUTE') a, has_function_privilege('service_role','public.ack_cron_alert_022(bigint)','EXECUTE') b, has_function_privilege('service_role','public.dead_cron_alert_022(bigint)','EXECUTE') c")).every(r=>r.a&&r.b&&r.c));
await chk('anon sem acesso a tabela', async()=>(await q("select has_table_privilege('anon','public.cron_failure_alerts_021','SELECT') x")).every(r=>!r.x));
await chk('job reagendado a cada 15min', async()=>(await q("select schedule from cron.job where jobname='cryptal-cron-failure-check'")).some(r=>r.schedule==='*/15 * * * *'));

await c.query(R('099_validate.sql'));
await c.query('rollback'); await c.end();
})().catch(e=>{console.error('FALHA',e.message);process.exitCode=1});

require('dotenv').config({quiet:true, path: require('path').join(__dirname,'..','.env')});
const fs=require('fs');
const{Client}=require('pg');
const R=(f)=>fs.readFileSync(__dirname+'/../migrations/'+f,'utf8').replace(/^\uFEFF/,'');
(async()=>{
const c=new Client({host:process.env.PGHOST,port:+(process.env.PGPORT||5432),user:process.env.PGUSER,password:process.env.PGPASSWORD,database:process.env.PGDATABASE,ssl: require('../scripts/db-config').ssl});
await c.connect(); await c.query('begin');
const q=async(s,a)=> (await c.query(s,a)).rows;
const chk=async(n,cond)=>{const ok=await cond(); console.log(ok?'OK  ':'FALHA',n); if(!ok) process.exitCode=1};

console.log('--- desfazendo 025 e 024 ---');
await c.query(R('rollback_025.sql'));
await c.query(R('rollback_024.sql'));
await chk('claim_cron_alerts_022 removida', async()=>(await q("select 1 from pg_proc where proname='claim_cron_alerts_022'")).length===0);
await chk('ack_cron_alert_022 removida', async()=>(await q("select 1 from pg_proc where proname='ack_cron_alert_022'")).length===0);
await chk('service_role tem select direto de volta', async()=>(await q("select has_table_privilege('service_role','public.cron_failure_alerts_021','SELECT') x")).every(r=>r.x));
await chk('tabela ainda existe apos 024', async()=>(await q("select 1 from pg_class where relname='cron_failure_alerts_021' and relkind='r'")).length===1);

console.log('--- desfazendo 023 ---');
await c.query(R('rollback_023.sql'));
await chk('verify_cron_failures_021 existe', async()=>(await q("select 1 from pg_proc where proname='verify_cron_failures_021'")).length===1);
await chk('poda voltou a ser incondicional', async()=>(await q("select prosrc from pg_proc where proname='verify_cron_failures_021'")).every(r=>!/notified_at/i.test(r.prosrc)));
await chk('insert da verificacao preservado', async()=>(await q("select prosrc from pg_proc where proname='verify_cron_failures_021'")).every(r=>/cryptal-cron-failure-check/i.test(r.prosrc)));

console.log('--- desfazendo 022 ---');
await c.query(R('rollback_022.sql'));
await chk('coluna notified_at removida', async()=>(await q("select 1 from information_schema.columns where table_name='cron_failure_alerts_021' and column_name='notified_at'")).length===0);
await chk('coluna notify_attempts removida', async()=>(await q("select 1 from information_schema.columns where table_name='cron_failure_alerts_021' and column_name='notify_attempts'")).length===0);
await chk('indice _022 removido', async()=>(await q("select 1 from pg_indexes where schemaname='public' and indexname='idx_cron_failure_alerts_pending_022'")).length===0);
await chk('indice started_021 preservado', async()=>(await q("select 1 from pg_indexes where schemaname='public' and indexname='idx_cron_failure_alerts_started_021'")).length===1);

console.log('--- desfazendo 021 ---');
await c.query(R('rollback_021.sql'));
await chk('tabela removida', async()=>(await q("select 1 from pg_class where relname='cron_failure_alerts_021' and relkind='r'")).length===0);
await chk('verify_cron_failures_021 removida', async()=>(await q("select 1 from pg_proc where proname='verify_cron_failures_021'")).length===0);
await chk('job desagendado', async()=>(await q("select 1 from cron.job where jobname='cryptal-cron-failure-check'")).length===0);

await c.query("delete from schema_migrations where version like '02%'");
await c.query("insert into schema_migrations(version) values ('020_anterior')");

console.log('--- reaplicando 021..025 ---');
await c.query(R('021_cron_failure_alerts.sql'));
await c.query(R('022_cron_alert_notify_state.sql'));
await c.query(R('023_cron_alert_prune_guard.sql'));
await c.query(R('024_claim_ack_alertas.sql'));
await c.query(R('025_cron_alert_dead_state.sql'));

await chk('colunas restauradas', async()=>(await q("select column_name from information_schema.columns where table_name='cron_failure_alerts_021' and column_name in ('notified_at','notify_attempts','dead_at')")).length===3);
await chk('claim/ack/dead restauradas', async()=>(await q("select 1 from pg_proc where proname in ('claim_cron_alerts_022','ack_cron_alert_022','dead_cron_alert_022')")).length===3);
await chk('poda condicionada a notified/attempts', async()=>(await q("select prosrc from pg_proc where proname='verify_cron_failures_021'")).every(r=>/notify_attempts >= 5/i.test(r.prosrc)));
await chk('service_role sem select direto', async()=>(await q("select has_table_privilege('service_role','public.cron_failure_alerts_021','SELECT') x")).every(r=>!r.x));
await chk('job reagendado', async()=>(await q("select schedule from cron.job where jobname='cryptal-cron-failure-check'")).some(r=>r.schedule==='*/15 * * * *'));

await c.query(R('099_validate.sql'));
await c.query('rollback'); await c.end();
})().catch(e=>{console.error('FALHA',e.message);process.exitCode=1});

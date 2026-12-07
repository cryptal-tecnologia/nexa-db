SELECT count(*) AS tabelas FROM pg_tables WHERE schemaname='public';
SELECT key,value FROM settings ORDER BY key;
SELECT column_name,data_type FROM information_schema.columns WHERE table_name='wallets' ORDER BY ordinal_position;
SELECT tablename,rowsecurity FROM pg_tables WHERE schemaname='public' ORDER BY tablename;

select 'funcoes_novas' as bloco, count(*)::text as valor
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and p.proname in ('deposits_referral','deposits_referral_estorno','reserva_diaria')
union all
select 'triggers_deposits', count(*)::text
  from pg_trigger t join pg_class c on c.oid = t.tgrelid
 where c.relname = 'deposits' and not t.tgisinternal
union all
select 'settings_referral_reserva', coalesce(string_agg(key || '=' || value, ' ' order by key), 'nenhum')
  from settings
 where key like 'referral\_n%\_bps' or key = 'reserve_pct_bps'
union all
select 'cron_jobs', coalesce(string_agg(jobname || ' @ ' || schedule, ' ' order by jobname), 'nenhum')
  from cron.job
union all
select 'referrals_linhas', count(*)::text from referrals
union all
select 'reserve_linhas', count(*)::text from reserve;
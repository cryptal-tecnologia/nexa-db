do $$
declare
  v_jobid bigint;
begin
  for v_jobid in
    select jobid from cron.job where jobname = 'cryptal-cron-failure-check'
  loop
    perform cron.unschedule(v_jobid);
  end loop;
end;
$$;

drop function if exists public.verify_cron_failures_021();
drop index if exists public.idx_cron_failure_alerts_started_021;
drop table if exists public.cron_failure_alerts_021;

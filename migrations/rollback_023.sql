-- desfaz 023: volta a poda incondicional por started_at, como em 021.
create or replace function public.verify_cron_failures_021()
 returns table(runid bigint, job_name text, status text, return_message text, started_at timestamp with time zone, detected_at timestamp with time zone)
 language plpgsql
 security definer
 set search_path to ''
as $function$
#variable_conflict use_column
declare
  v_now timestamptz := pg_catalog.now();
begin
  delete from public.cron_failure_alerts_021 as a
   where a.started_at < v_now - interval '24 hours';

  insert into public.cron_failure_alerts_021
    (runid, jobid, job_name, status, return_message, started_at, ended_at)
  select d.runid, d.jobid, j.jobname, d.status, d.return_message, d.start_time, d.end_time
    from cron.job_run_details as d
    join cron.job as j on j.jobid = d.jobid
   where j.jobname in (
       'cryptal-liberar-bonus',
       'cryptal-reserva-diaria',
       'cryptal-accrual-diario',
       'cryptal-cron-failure-check'
     )
     and d.status = 'failed'
     and d.start_time >= v_now - interval '24 hours'
     and d.start_time <= v_now
  on conflict (runid) do nothing;

  return query
  select a.runid, a.job_name, a.status, a.return_message, a.started_at, a.detected_at
    from public.cron_failure_alerts_021 as a
   where a.started_at >= v_now - interval '24 hours'
     and a.started_at <= v_now
   order by a.started_at desc, a.runid desc;
end;
$function$;

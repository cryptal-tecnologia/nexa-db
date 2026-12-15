drop function if exists public.dead_cron_alert_022(bigint);

drop index if exists idx_cron_failure_alerts_pending_025;

create index if not exists idx_cron_failure_alerts_pending_022
  on public.cron_failure_alerts_021 (detected_at)
  where notified_at is null;

alter table public.cron_failure_alerts_021
  drop column if exists dead_at;

create or replace function public.claim_cron_alerts_022(p_lote int default 20)
returns table (runid bigint, job_name text, return_message text, started_at timestamptz)
language plpgsql security definer set search_path = ''
as $function$
#variable_conflict use_column
begin
  return query
  with lote as (
    select a.runid from public.cron_failure_alerts_021 a
     where a.notified_at is null and a.notify_attempts < 5
     order by a.detected_at, a.runid
     limit p_lote
     for update skip locked
  )
  update public.cron_failure_alerts_021 a
     set notify_attempts = a.notify_attempts + 1
    from lote where a.runid = lote.runid
  returning a.runid, a.job_name, a.return_message, a.started_at;
end;
$function$;

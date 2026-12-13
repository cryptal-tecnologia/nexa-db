-- 021: registra falhas recentes dos workers financeiros e as expoe ao backend
create table if not exists public.cron_failure_alerts_021 (
  runid bigint primary key,
  jobid bigint not null,
  job_name text not null check (job_name in (
    'cryptal-liberar-bonus',
    'cryptal-reserva-diaria',
    'cryptal-accrual-diario',
    'cryptal-cron-failure-check'
  )),
  status text not null check (status = 'failed'),
  return_message text,
  started_at timestamptz not null,
  ended_at timestamptz,
  detected_at timestamptz not null default pg_catalog.now()
);

alter table public.cron_failure_alerts_021
  drop constraint if exists cron_failure_alerts_021_job_name_check;

alter table public.cron_failure_alerts_021
  add constraint cron_failure_alerts_021_job_name_check
  check (job_name in (
    'cryptal-liberar-bonus',
    'cryptal-reserva-diaria',
    'cryptal-accrual-diario',
    'cryptal-cron-failure-check'
  ));

create index if not exists idx_cron_failure_alerts_started_021
  on public.cron_failure_alerts_021 (started_at desc);

alter table public.cron_failure_alerts_021 enable row level security;
revoke all on table public.cron_failure_alerts_021 from public, anon, authenticated;
grant select on table public.cron_failure_alerts_021 to service_role;

create or replace function public.verify_cron_failures_021()
returns table (
  runid bigint,
  job_name text,
  status text,
  return_message text,
  started_at timestamptz,
  detected_at timestamptz
)
language plpgsql
security definer
set search_path = ''
as $$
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
$$;

revoke all on function public.verify_cron_failures_021() from public, anon, authenticated;
grant execute on function public.verify_cron_failures_021() to service_role;

do $$
declare
  v_jobid bigint;
begin
  for v_jobid in
    select jobid from cron.job where jobname = 'cryptal-cron-failure-check'
  loop
    perform cron.unschedule(v_jobid);
  end loop;

  perform cron.schedule(
    'cryptal-cron-failure-check',
    '*/15 * * * *',
    'select * from public.verify_cron_failures_021();'
  );
end;
$$;


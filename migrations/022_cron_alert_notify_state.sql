alter table public.cron_failure_alerts_021
  add column if not exists notified_at timestamptz,
  add column if not exists notify_attempts integer not null default 0;

create index if not exists idx_cron_failure_alerts_pending_022
  on public.cron_failure_alerts_021 (detected_at)
  where notified_at is null;

-- desfaz 022. Rodar depois de rollback_024 (a claim usa notify_attempts).
drop index if exists public.idx_cron_failure_alerts_pending_022;

alter table public.cron_failure_alerts_021
  drop column if exists notify_attempts;

alter table public.cron_failure_alerts_021
  drop column if exists notified_at;

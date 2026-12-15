grant execute on function public.claim_cron_alerts_022(int) to public, anon, authenticated;
grant execute on function public.ack_cron_alert_022(bigint) to public, anon, authenticated;
grant execute on function public.dead_cron_alert_022(bigint) to public, anon, authenticated;

grant insert, update, delete, truncate on public.cron_failure_alerts_021 to service_role;
revoke select on public.cron_failure_alerts_021 from service_role;

grant all on public.cron_failure_alerts_021 to anon, authenticated;

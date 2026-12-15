revoke all on function public.claim_cron_alerts_022(int) from public, anon, authenticated;
revoke all on function public.ack_cron_alert_022(bigint) from public, anon, authenticated;
revoke all on function public.dead_cron_alert_022(bigint) from public, anon, authenticated;

grant execute on function public.claim_cron_alerts_022(int) to service_role;
grant execute on function public.ack_cron_alert_022(bigint) to service_role;
grant execute on function public.dead_cron_alert_022(bigint) to service_role;

revoke insert, update, delete, truncate on public.cron_failure_alerts_021 from service_role;
grant select on public.cron_failure_alerts_021 to service_role;

revoke all on public.cron_failure_alerts_021 from anon, authenticated;

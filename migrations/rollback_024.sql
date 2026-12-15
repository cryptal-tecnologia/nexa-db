-- desfaz 024: remove as funcoes de fila e devolve o select direto a service_role.
drop function if exists public.ack_cron_alert_022(bigint);
drop function if exists public.claim_cron_alerts_022(int);

grant select on table public.cron_failure_alerts_021 to service_role;

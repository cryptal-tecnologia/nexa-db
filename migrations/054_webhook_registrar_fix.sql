-- F-06: webhook_registrar atribuia boolean ao parametro jsonb p_payload
-- o valor era convertido para json e estourava "invalid input syntax for type json"

create or replace function public.webhook_registrar(
  p_event_id text,
  p_event_type text,
  p_deposit_id uuid,
  p_payload jsonb
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_inseriu boolean;
begin
  insert into public.webhook_events (event_id, event_type, deposit_id, payload)
  values (p_event_id, p_event_type, p_deposit_id, p_payload)
  on conflict (event_id) do nothing
  returning true into v_inseriu;

  return coalesce(v_inseriu, false);
end;
$function$;

revoke all on function public.webhook_registrar(text, text, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.webhook_registrar(text, text, uuid, jsonb) to service_role;
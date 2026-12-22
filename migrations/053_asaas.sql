-- F-06: fluxo Asaas de ponta a ponta (cobranca PIX, webhook idempotente e pagamento de saque)
-- toda escrita de status passa por RPC com a marca de sessao cryptal.operando
-- webhook_events garante idempotencia por event_id e guarda o payload bruto

-- 1) eventos de webhook
create table if not exists public.webhook_events (
  id bigserial primary key,
  provider text not null default 'asaas',
  event_id text not null unique,
  event_type text,
  deposit_id uuid references public.deposits(id) on delete set null,
  payload jsonb,
  recebido_em timestamptz not null default now(),
  processado_em timestamptz,
  erro text
);

create index if not exists idx_webhook_events_pendentes
  on public.webhook_events (recebido_em)
  where processado_em is null;

alter table public.webhook_events enable row level security;
revoke all on public.webhook_events from anon, authenticated;
grant all on public.webhook_events to service_role;
grant usage, select on sequence public.webhook_events_id_seq to service_role;

-- 2) customer Asaas no usuario
alter table public.users add column if not exists asaas_customer_id text;

create unique index if not exists users_asaas_customer_id_key
  on public.users (asaas_customer_id)
  where asaas_customer_id is not null;

-- 3) um pagamento Asaas por deposito
create unique index if not exists deposits_asaas_payment_id_key
  on public.deposits (asaas_payment_id)
  where asaas_payment_id is not null;

-- 4) validade da cobranca PIX em minutos
insert into public.settings (key, value) values ('asaas_pix_expira_min', 30)
on conflict (key) do nothing;

-- 5) confirmacao de deposito: pending -> confirmed, idempotente
create or replace function public.deposito_confirmar(p_deposit_id uuid, p_asaas_payment_id text default null)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_status text;
begin
  perform pg_catalog.set_config('cryptal.operando', 'on', true);

  update public.deposits
     set status = 'confirmed',
         asaas_payment_id = coalesce(p_asaas_payment_id, asaas_payment_id)
   where id = p_deposit_id
     and status = 'pending'
  returning status into v_status;

  if v_status is not null then
    return v_status;
  end if;

  select d.status into v_status from public.deposits as d where d.id = p_deposit_id;
  return v_status;
end;
$function$;

-- 6) falha de deposito: pending -> failed, idempotente
create or replace function public.deposito_falhar(p_deposit_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_status text;
begin
  perform pg_catalog.set_config('cryptal.operando', 'on', true);

  update public.deposits
     set status = 'failed',
         asaas_payment_id = asaas_payment_id
   where id = p_deposit_id
     and status = 'pending'
  returning status into v_status;

  if v_status is not null then
    return v_status;
  end if;

  select d.status into v_status from public.deposits as d where d.id = p_deposit_id;
  return v_status;
end;
$function$;

-- 7) estorno de deposito: confirmed -> refunded, idempotente
create or replace function public.deposito_estornar(p_deposit_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_status text;
begin
  perform pg_catalog.set_config('cryptal.operando', 'on', true);

  update public.deposits
     set status = 'refunded',
         asaas_payment_id = asaas_payment_id
   where id = p_deposit_id
     and status = 'confirmed'
  returning status into v_status;

  if v_status is not null then
    return v_status;
  end if;

  select d.status into v_status from public.deposits as d where d.id = p_deposit_id;
  return v_status;
end;
$function$;

-- 8) saque: valida a transicao contra o dominio real do check constraint
-- pending -> processing; pending -> failed; processing -> paid; processing -> failed; paid -> refunded
create or replace function public.saque_marcar(p_withdrawal_id uuid, p_status text, p_transfer_id text default null)
returns text
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_atual text;
  v_status text;
begin
  select w.status into v_atual
    from public.withdrawals as w
   where w.id = p_withdrawal_id
   for update;

  if v_atual is null then
    return null;
  end if;

  if p_status is null then
    raise exception 'status ausente' using errcode = 'check_violation';
  end if;

  if p_status is distinct from v_atual then
    if not (
         (v_atual = 'pending'    and p_status in ('processing','failed'))
      or (v_atual = 'processing' and p_status in ('paid','failed'))
      or (v_atual = 'paid'       and p_status = 'refunded')
    ) then
      raise exception 'transicao invalida: % -> %', v_atual, p_status using errcode = 'check_violation';
    end if;

    perform pg_catalog.set_config('cryptal.operando', 'on', true);

    update public.withdrawals
       set status = p_status,
           asaas_transfer_id = coalesce(p_transfer_id, asaas_transfer_id)
     where id = p_withdrawal_id
       and status = v_atual
    returning status into v_status;

    if v_status is null then
      raise exception 'saque % mudou de estado durante a marcacao', p_withdrawal_id using errcode = 'check_violation';
    end if;
  elsif p_transfer_id is not null then
    update public.withdrawals
       set asaas_transfer_id = coalesce(p_transfer_id, asaas_transfer_id)
     where id = p_withdrawal_id;
  end if;

  return p_status;
end;
$function$;

-- 9) registro idempotente do evento; false quando repetido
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
begin
  insert into public.webhook_events (event_id, event_type, deposit_id, payload)
  values (p_event_id, p_event_type, p_deposit_id, p_payload)
  on conflict (event_id) do nothing
  returning true into p_payload;

  return p_payload is not null;
end;
$function$;

-- 10) ACL: somente service_role executa
revoke all on function public.deposito_confirmar(uuid, text) from public, anon, authenticated;
revoke all on function public.deposito_falhar(uuid) from public, anon, authenticated;
revoke all on function public.deposito_estornar(uuid) from public, anon, authenticated;
revoke all on function public.saque_marcar(uuid, text, text) from public, anon, authenticated;
revoke all on function public.webhook_registrar(text, text, uuid, jsonb) from public, anon, authenticated;

grant execute on function public.deposito_confirmar(uuid, text) to service_role;
grant execute on function public.deposito_falhar(uuid) to service_role;
grant execute on function public.deposito_estornar(uuid) to service_role;
grant execute on function public.saque_marcar(uuid, text, text) to service_role;
grant execute on function public.webhook_registrar(text, text, uuid, jsonb) to service_role;
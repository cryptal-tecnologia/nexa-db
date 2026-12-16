-- 027: reserva de imposto (DAS) - 6% de cada deposito confirmado

insert into settings (key, value) values ('tax_reserve_bps', '600')
  on conflict (key) do nothing;

create table if not exists tax_reserve (
  id          uuid primary key default gen_random_uuid(),
  deposit_id  uuid not null unique references deposits(id) on delete cascade,
  amount      bigint not null check (amount >= 0),
  dia         date not null default current_date,
  created_at  timestamptz not null default now()
);

alter table tax_reserve enable row level security;
drop policy if exists tax_reserve_service on tax_reserve;
create policy tax_reserve_service on tax_reserve
  for all to service_role using (true) with check (true);

revoke all on table public.tax_reserve from anon, authenticated;

create or replace function public.deposito_reserva_imposto()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare v_bps bigint;
begin
  if new.status = 'confirmed' and old.status <> 'confirmed' then
    select value::bigint into v_bps from settings where key = 'tax_reserve_bps';
    if v_bps is null then
      raise exception 'setting tax_reserve_bps ausente' using errcode = 'check_violation';
    end if;
    insert into tax_reserve (deposit_id, amount)
      values (new.id, floor(new.amount * v_bps / 10000.0)::bigint)
      on conflict (deposit_id) do nothing;
  end if;
  return new;
end $$;

revoke all on function public.deposito_reserva_imposto() from public, anon, authenticated;

drop trigger if exists trg_deposito_reserva_imposto on deposits;
create trigger trg_deposito_reserva_imposto
  after update on deposits
  for each row execute function public.deposito_reserva_imposto();

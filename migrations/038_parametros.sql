-- 038: parametros do documento-base v1 (faixas, reserva, indicacao, teto de aporte, SLA de saque)

insert into public.settings (key, value) values
  ('referral_n1_bps', 1000),
  ('referral_n2_bps', 300),
  ('referral_n3_bps', 200),
  ('reserve_pct_bps', 3500),
  ('max_deposit', 5000000),
  ('withdraw_sla_hours', 24),
  ('withdraw_sla_big_hours', 72),
  ('withdraw_big_threshold', 500000),
  ('new_account_days', 7),
  ('new_account_sla_hours', 24)
on conflict (key) do update set value = excluded.value, updated_at = pg_catalog.now();

create table if not exists public.tiers (
  id int primary key,
  min_amount bigint not null unique,
  max_amount bigint,
  cycle_days int not null check (cycle_days > 0),
  daily_rate_bps int not null check (daily_rate_bps > 0),
  withdraw_immediate_limit bigint not null check (withdraw_immediate_limit > 0)
);

alter table public.tiers enable row level security;
drop policy if exists tiers_select on public.tiers;
create policy tiers_select on public.tiers for select to authenticated using (true);

insert into public.tiers (id, min_amount, max_amount, cycle_days, daily_rate_bps, withdraw_immediate_limit) values
  (1, 20000, 99999, 30, 80, 30000),
  (2, 100000, 499999, 45, 90, 50000),
  (3, 500000, 1999999, 60, 100, 100000),
  (4, 2000000, null, 90, 110, 200000)
on conflict (id) do update set
  min_amount = excluded.min_amount,
  max_amount = excluded.max_amount,
  cycle_days = excluded.cycle_days,
  daily_rate_bps = excluded.daily_rate_bps,
  withdraw_immediate_limit = excluded.withdraw_immediate_limit;

revoke all on table public.tiers from anon, authenticated;
grant select on table public.tiers to authenticated;
grant all on table public.tiers to service_role;

create or replace function public.deposits_limite()
returns trigger
language plpgsql
security definer
set search_path to ''
as $function$
declare v_min bigint; v_max bigint;
begin
  select s.value into v_min from public.settings as s where s.key = 'min_deposit';
  select s.value into v_max from public.settings as s where s.key = 'max_deposit';

  if v_min is not null and new.amount < v_min then
    raise exception 'aporte abaixo do minimo: % centavos', v_min using errcode = 'check_violation';
  end if;

  if v_max is not null and new.amount > v_max then
    raise exception 'aporte acima do teto: % centavos', v_max using errcode = 'check_violation';
  end if;

  return new;
end;
$function$;

revoke all on function public.deposits_limite() from public, anon, authenticated;

drop trigger if exists deposits_limite on public.deposits;
create trigger deposits_limite before insert on public.deposits
for each row execute function public.deposits_limite();

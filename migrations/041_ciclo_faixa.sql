-- 041: ciclo e taxa por faixa (parte 1: faixa do aporte, prazo e backfill)

create or replace function public.tier_do_valor(p_amount bigint)
returns int
language sql
stable
security definer
set search_path = ''
as $$
  select t.id
    from public.tiers as t
   where p_amount >= t.min_amount
     and (t.max_amount is null or p_amount <= t.max_amount)
   limit 1;
$$;

revoke all on function public.tier_do_valor(bigint) from public, anon, authenticated;
grant execute on function public.tier_do_valor(bigint) to service_role;

alter table public.deposits add column if not exists tier_id int references public.tiers(id);

create or replace function public.deposits_tier()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare v_tier int;
begin
  v_tier := public.tier_do_valor(new.amount);

  if v_tier is null then
    raise exception 'sem faixa para o valor: % centavos', new.amount using errcode = 'check_violation';
  end if;

  new.tier_id := v_tier;
  return new;
end;
$function$;

revoke all on function public.deposits_tier() from public, anon, authenticated;

drop trigger if exists deposits_tier on public.deposits;
create trigger deposits_tier before insert or update of amount, status on public.deposits
for each row execute function public.deposits_tier();

update public.deposits set tier_id = public.tier_do_valor(amount) where tier_id is null;

update public.deposit_holds h
   set release_at = d.confirmed_at + pg_catalog.make_interval(days => t.cycle_days)
  from public.deposits d
  join public.tiers t on t.id = d.tier_id
 where h.deposit_id = d.id
   and not h.released
   and d.confirmed_at is not null;

create or replace function public.deposits_hold()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare v_dias bigint;
begin
  if new.status = 'confirmed' and old.status is distinct from 'confirmed' then
    select t.cycle_days into v_dias
      from public.tiers as t
     where t.id = new.tier_id;

    if v_dias is null then
      select s.value into v_dias from public.settings as s where s.key = 'hold_days';
    end if;

    insert into public.deposit_holds (user_id, deposit_id, amount, release_at)
    values (new.user_id, new.id, new.amount,
            pg_catalog.now() + pg_catalog.make_interval(days => coalesce(v_dias, 30)::int))
    on conflict (deposit_id) do nothing;
  end if;

  if new.status = 'refunded' and old.status is distinct from 'refunded' then
    delete from public.deposit_holds where deposit_id = new.id;
  end if;

  return new;
end;
$function$;

revoke all on function public.deposits_hold() from public, anon, authenticated;

drop trigger if exists deposits_hold on public.deposits;
create trigger deposits_hold after update on public.deposits
for each row execute function public.deposits_hold();

create or replace function public.accrual_diario()
returns int language plpgsql security definer set search_path = '' as $function$
declare
  v_dia date := (pg_catalog.now() at time zone 'America/Sao_Paulo')::date;
  v_default bigint;
  v_n int := 0;
  v_base bigint;
  v_peso numeric;
  v_bps int;
  v_amount bigint;
  v_saldo bigint;
  v_log_id uuid;
  r record;
begin
  select s.value into v_default from public.settings as s where s.key = 'daily_rate_bps';

  for r in
    select w.user_id
      from public.wallets as w
     where exists (
             select 1 from public.deposit_holds as h
              where h.user_id = w.user_id and not h.released
           )
       and not exists (
             select 1 from public.accrual_log as a
              where a.user_id = w.user_id
                and a.created_at > pg_catalog.now() - interval '50 minutes'
           )
     order by w.user_id
     for update skip locked
  loop
    select coalesce(sum(h.amount), 0),
           coalesce(sum(h.amount::numeric * coalesce(t.daily_rate_bps, v_default)), 0)
      into v_base, v_peso
      from public.deposit_holds as h
      join public.deposits as d on d.id = h.deposit_id
      left join public.tiers as t on t.id = d.tier_id
     where h.user_id = r.user_id
       and not h.released;

    if v_base is null or v_base = 0 or v_default is null then
      continue;
    end if;

    v_amount := floor((v_peso + 5000 * 24) / (10000 * 24))::bigint;
    if v_amount < 1 then continue; end if;

    v_bps := floor(v_peso / v_base + 0.5)::int;

    insert into public.accrual_log (user_id, dia, base, rate_bps, amount)
    values (r.user_id, v_dia, v_base, v_bps, v_amount)
    returning id into v_log_id;

    update public.wallets set saldo_disponivel = saldo_disponivel + v_amount, updated_at = pg_catalog.now()
     where user_id = r.user_id
    returning saldo_disponivel into v_saldo;

    insert into public.transactions (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
    values (r.user_id, 'accrual', v_amount, v_saldo, 'saldo_disponivel', 'accrual_log', v_log_id, 'rendimento do ciclo');

    v_n := v_n + 1;
  end loop;

  return v_n;
end $function$;

revoke all on function public.accrual_diario() from public, anon, authenticated;

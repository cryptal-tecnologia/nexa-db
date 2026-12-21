-- 047 (F-13): o arredondamento por parcela horaria descartava o resto e bases
-- pequenas rendiam menos que a taxa. O resto do numerador passa a ficar na
-- carteira (accrual_carry) e entra na parcela seguinte, sem perder centavos.

alter table public.wallets add column if not exists accrual_carry bigint not null default 0 check (accrual_carry >= 0);

create or replace function public.accrual_diario()
returns int language plpgsql security definer set search_path = '' as $function$
declare
  v_dia date := (pg_catalog.now() at time zone 'America/Sao_Paulo')::date;
  v_default bigint;
  v_n int := 0;
  v_base bigint;
  v_peso numeric;
  v_bps int;
  v_num bigint;
  v_amount bigint;
  v_resto bigint;
  v_saldo bigint;
  v_log_id uuid;
  r record;
begin
  select s.value into v_default from public.settings as s where s.key = 'daily_rate_bps';

  for r in
    select w.user_id, w.accrual_carry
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

    -- numerador inteiro: peso da parcela mais o resto acumulado da carteira
    v_num := v_peso::bigint + r.accrual_carry;
    -- divisao inteira de bigint nao negativo equivale a floor
    v_amount := v_num / 240000;
    v_resto := v_num - v_amount * 240000;
    v_bps := floor(v_peso / v_base + 0.5)::int;

    insert into public.accrual_log (user_id, dia, base, rate_bps, amount)
    values (r.user_id, v_dia, v_base, v_bps, v_amount)
    returning id into v_log_id;

    -- o carry sempre e regravado, inclusive quando a parcela ainda nao fecha centavo
    update public.wallets
       set saldo_disponivel = saldo_disponivel + v_amount,
           accrual_carry = v_resto,
           updated_at = pg_catalog.now()
     where user_id = r.user_id
    returning saldo_disponivel into v_saldo;

    insert into public.transactions (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
    values (r.user_id, 'accrual', v_amount, v_saldo, 'saldo_disponivel', 'accrual_log', v_log_id, 'rendimento do ciclo');

    if v_amount > 0 then
      v_n := v_n + 1;
    end if;
  end loop;

  return v_n;
end $function$;

revoke all on function public.accrual_diario() from public, anon, authenticated;
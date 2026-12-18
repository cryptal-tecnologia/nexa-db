-- 035: rendimento de hora em hora (1/24 do dia) com dedupe de 50 minutos
alter table public.accrual_log drop constraint if exists accrual_log_user_id_dia_key;

create or replace function public.accrual_diario()
returns int language plpgsql security definer set search_path = '' as $$
declare
  v_dia date := (pg_catalog.now() at time zone 'America/Sao_Paulo')::date;
  v_bps bigint;
  v_n int := 0;
  v_base bigint;
  v_amount bigint;
  v_saldo bigint;
  v_log_id uuid;
  r record;
begin
  select s.value into v_bps from public.settings as s where s.key = 'daily_rate_bps';
  if v_bps is null then raise exception 'setting daily_rate_bps ausente' using errcode = 'check_violation'; end if;

  for r in
    select w.user_id,
           w.saldo_travado + coalesce((select sum(h.amount) from public.deposit_holds as h where h.user_id = w.user_id and not h.released), 0) as base
      from public.wallets as w
     where (w.saldo_travado > 0 or exists (select 1 from public.deposit_holds as h where h.user_id = w.user_id and not h.released))
       and not exists (
         select 1 from public.accrual_log as a
          where a.user_id = w.user_id and a.created_at > pg_catalog.now() - interval '50 minutes'
       )
     order by w.user_id
     for update skip locked
  loop
    v_base := r.base;
    v_amount := (v_base * v_bps + 5000 * 24) / (10000 * 24);
    if v_amount < 1 then continue; end if;

    insert into public.accrual_log (user_id, dia, base, rate_bps, amount)
    values (r.user_id, v_dia, v_base, v_bps::int, v_amount)
    returning id into v_log_id;

    update public.wallets set saldo_disponivel = saldo_disponivel + v_amount, updated_at = pg_catalog.now()
     where user_id = r.user_id
    returning saldo_disponivel into v_saldo;

    insert into public.transactions (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
    values (r.user_id, 'accrual', v_amount, v_saldo, 'saldo_disponivel', 'accrual_log', v_log_id, 'rendimento do ciclo');

    v_n := v_n + 1;
  end loop;

  return v_n;
end $$;

revoke all on function public.accrual_diario() from public, anon, authenticated;

do $$
declare v_jobid bigint;
begin
  for v_jobid in select jobid from cron.job where jobname = 'cryptal-accrual-diario' loop perform cron.unschedule(v_jobid); end loop;
  perform cron.schedule('cryptal-accrual-diario', '7 * * * *', 'select public.accrual_diario();');
end $$;

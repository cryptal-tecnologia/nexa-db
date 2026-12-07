create or replace function public.reserva_diaria()
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_dia date := (pg_catalog.now() at time zone 'America/Sao_Paulo')::date;
  v_pct bigint;
  v_liab bigint;
  v_res bigint;
begin
  select s.value into v_pct
    from public.settings as s
   where s.key = 'reserve_pct_bps';

  if v_pct is null then
    raise exception 'setting reserve_pct_bps ausente' using errcode = 'check_violation';
  end if;

  select coalesce(sum(w.saldo_disponivel + w.saldo_travado + w.saldo_comissao), 0)
    into v_liab
    from public.wallets as w;

  v_res := (v_liab * v_pct + 5000) / 10000;

  insert into public.reserve (day, liability, reserve_amount)
  values (v_dia, v_liab, v_res)
  on conflict (day) do update
    set liability = excluded.liability,
        reserve_amount = excluded.reserve_amount;

  return v_res;
end;
$$;

revoke all on function public.reserva_diaria() from public, anon, authenticated;

do $$
declare
  v_jobid bigint;
begin
  for v_jobid in select jobid from cron.job where jobname = 'cryptal-reserva-diaria'
  loop
    perform cron.unschedule(v_jobid);
  end loop;

  perform cron.schedule(
    'cryptal-reserva-diaria',
    '10 3 * * *',
    'select public.reserva_diaria();'
  );
end;
$$;
-- 051: reserve guarda meta e caixa medido
-- reserve_amount continua sendo a meta contabil sobre o passivo
-- cobertura_bps é o caixa real apurado por public.cobertura_bps()

alter table public.reserve add column if not exists cobertura_bps bigint;

comment on table public.reserve is
  'Historico diario da reserva. reserve_amount é meta calculada sobre o passivo (wallets) por reserve_pct_bps; cobertura_bps é o caixa real medido por public.cobertura_bps() na data do registro. Nao ha prova de custodia externa, os valores sao contabilidade interna.';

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
  v_cob bigint;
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
  v_cob := public.cobertura_bps();

  insert into public.reserve (day, liability, reserve_amount, cobertura_bps)
  values (v_dia, v_liab, v_res, v_cob)
  on conflict (day) do update
    set liability = excluded.liability,
        reserve_amount = excluded.reserve_amount,
        cobertura_bps = excluded.cobertura_bps;

  return v_res;
end;
$$;

revoke all on function public.reserva_diaria() from public, anon, authenticated;

create or replace function public.liberar_bonus_vencidos()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_n int := 0;
  v_trav bigint;
  v_disp bigint;
  v_ok boolean;
begin
  for r in
    select b.id, b.user_id, b.amount
      from public.bonuses as b
     where not b.unlocked
       and b.locked_until <= pg_catalog.now()
     order by b.id
     for update skip locked
  loop
    update public.wallets
       set saldo_travado = saldo_travado - r.amount,
           saldo_disponivel = saldo_disponivel + r.amount,
           updated_at = pg_catalog.now()
     where user_id = r.user_id
       and saldo_travado >= r.amount
    returning saldo_travado, saldo_disponivel into v_trav, v_disp;

    v_ok := found;

    update public.bonuses
       set unlocked = true
     where id = r.id;

    if not v_ok then
      continue;
    end if;

    insert into public.transactions
      (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
    values
      (r.user_id, 'bonus_unlock', r.amount, v_trav, 'saldo_travado', 'bonuses', r.id, 'bonus destravado'),
      (r.user_id, 'bonus_unlock', r.amount, v_disp, 'saldo_disponivel', 'bonuses', r.id, 'bonus liberado');

    v_n := v_n + 1;
  end loop;

  return v_n;
end;
$$;

revoke all on function public.liberar_bonus_vencidos() from public, anon, authenticated;

grant usage on schema cron to postgres;
grant all privileges on all tables in schema cron to postgres;

do $$
declare
  v_jobid bigint;
begin
  for v_jobid in
    select jobid from cron.job where jobname = 'cryptal-liberar-bonus'
  loop
    perform cron.unschedule(v_jobid);
  end loop;

  perform cron.schedule(
    'cryptal-liberar-bonus',
    '*/15 * * * *',
    'select public.liberar_bonus_vencidos();'
  );
end;
$$;

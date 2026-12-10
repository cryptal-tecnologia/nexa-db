-- rollback de 015..019: restaura o estado anterior (ordem inversa da aplicacao)
-- 017 e 099 sao validacoes puras: nada a desfazer.

-- 019
drop trigger if exists deposits_rate on public.deposits;
drop trigger if exists withdrawals_rate on public.withdrawals;
drop function if exists public.deposits_rate();
drop function if exists public.withdrawals_rate();
drop function if exists public.checa_rate(uuid, text, text, text, text);
drop index if exists public.idx_withdrawals_user;
delete from public.settings where key in
  ('rate_deposit_seconds','rate_deposit_max','rate_withdraw_seconds','rate_withdraw_max');

-- 018: repoe a versao com ordem invertida e o contrato de execucao anterior
CREATE OR REPLACE FUNCTION public.liberar_bonus_vencidos()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
      (r.user_id, 'bonus_unlock', -r.amount, v_trav, 'saldo_travado', 'bonuses', r.id, 'bonus destravado'),
      (r.user_id, 'bonus_unlock', r.amount, v_disp, 'saldo_disponivel', 'bonuses', r.id, 'bonus liberado');

    v_n := v_n + 1;
  end loop;

  return v_n;
end;
$function$;

revoke execute on function public.liberar_bonus_vencidos() from public, anon, authenticated, service_role;

-- 016: devolve update por coluna (estado da 001)
grant update (status) on public.deposits to authenticated;
grant update (status) on public.withdrawals to authenticated;

-- 015: fecha insert, restaura policies de update e o acesso de anon
revoke insert on public.deposits from authenticated;
revoke insert on public.withdrawals from authenticated;
drop policy if exists deposits_self_update on public.deposits;
create policy deposits_self_update on public.deposits for update to authenticated
using (user_id = auth.uid())
with check (user_id = auth.uid());
drop policy if exists withdrawals_self_update on public.withdrawals;
create policy withdrawals_self_update on public.withdrawals for update to authenticated
using (user_id = auth.uid())
with check (user_id = auth.uid());
grant all on public.wallet_debt to anon;
grant all on public.schema_migrations to anon;

delete from public.schema_migrations
 where version in ('015_cliente_cria','016_sem_update_cliente',
                   '017_valida_permissoes','018_liberar_bonus_guard','019_rate_limit');

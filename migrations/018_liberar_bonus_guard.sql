-- 018_liberar_bonus_guard.sql
-- Corrige ordem invertida em liberar_bonus_vencidos: o bonus era marcado
-- unlocked mesmo quando a wallet nao tinha saldo_travado suficiente.
-- Resultado antigo: valor preso em saldo_travado para sempre, sem ledger.

create or replace function public.liberar_bonus_vencidos()
returns integer
language plpgsql
security definer
set search_path to ''
as $function$
declare
  r record;
  v_n int := 0;
  v_trav bigint;
  v_disp bigint;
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

    -- guarda: sem travado suficiente o bonus NAO e marcado e tenta de novo depois
    if not found then
      continue;
    end if;

    update public.bonuses
       set unlocked = true
     where id = r.id;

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

-- reconciliacao: bonus que a versao com bug marcou como unlocked sem ledger
-- nenhum voltam para travado e serao processados pela versao corrigida.
update public.bonuses as b
   set unlocked = false
 where b.unlocked
   and not exists (
     select 1 from public.transactions as t
      where t.ref_table = 'bonuses'
        and t.ref_id = b.id
        and t.type = 'bonus_unlock'
   );

revoke execute on function public.liberar_bonus_vencidos() from public, anon, authenticated;
grant execute on function public.liberar_bonus_vencidos() to service_role;

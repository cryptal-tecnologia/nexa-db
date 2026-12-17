-- 029: corrige o sinal do lancamento de saque no ledger (debito negativo)
create or replace function public.withdrawals_blindado()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_min bigint; v_disp bigint; v_trav bigint; v_auth_uid uuid; v_hold bigint;
begin
  select s.value into v_min from public.settings as s where s.key = 'min_withdraw';
  if v_min is null then raise exception 'setting min_withdraw ausente' using errcode = 'check_violation'; end if;
  if new.amount is null or new.amount < v_min then raise exception 'saque minimo: % centavos', v_min using errcode = 'check_violation'; end if;
  v_auth_uid := auth.uid();
  new.user_id := coalesce(v_auth_uid, new.user_id);
  if new.user_id is null then raise exception 'user_id ausente' using errcode = 'not_null_violation'; end if;
  if v_auth_uid is not null then new.status := 'pending'; new.paid_at := null; new.asaas_transfer_id := null; end if;
  new.method := pg_catalog.lower(pg_catalog.btrim(new.method));
  new.destination := pg_catalog.btrim(new.destination);
  if new.method is null or new.method not in ('pix','usdc') then raise exception 'metodo invalido' using errcode = 'check_violation'; end if;
  if new.destination is null or new.destination = '' then raise exception 'destino obrigatorio' using errcode = 'check_violation'; end if;
  select coalesce(sum(h.amount), 0) into v_hold from public.deposit_holds as h where h.user_id = new.user_id and not h.released;
  update public.wallets
     set saldo_disponivel = saldo_disponivel - new.amount,
         saldo_travado = saldo_travado + new.amount,
         updated_at = pg_catalog.now()
   where user_id = new.user_id
     and saldo_disponivel - v_hold >= new.amount
  returning saldo_disponivel, saldo_travado into v_disp, v_trav;
  if not found then
    if exists (select 1 from public.wallets as w where w.user_id = new.user_id and w.saldo_disponivel >= new.amount) then
      raise exception 'valor em operacao: saque disponivel apos o ciclo' using errcode = 'check_violation';
    end if;
    raise exception 'saldo insuficiente' using errcode = 'check_violation';
  end if;
  insert into public.transactions
    (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
  values
    (new.user_id, 'withdraw', -new.amount, v_disp, 'saldo_disponivel', 'withdrawals', new.id, 'saque solicitado'),
    (new.user_id, 'withdraw', new.amount, v_trav, 'saldo_travado', 'withdrawals', new.id, 'valor travado');
  return new;
end $$;

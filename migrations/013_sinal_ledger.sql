-- debito negativo, credito positivo no ledger
CREATE OR REPLACE FUNCTION public.withdrawals_blindado()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_min bigint;
  v_disp bigint;
  v_trav bigint;
  v_auth_uid uuid;
begin
  select s.value into v_min
    from public.settings as s
   where s.key = 'min_withdraw';

  if v_min is null then
    raise exception 'setting min_withdraw ausente'
      using errcode = 'check_violation';
  end if;

  if new.amount is null or new.amount < v_min then
    raise exception 'saque minimo: % centavos', v_min
      using errcode = 'check_violation';
  end if;

  v_auth_uid := auth.uid();
  new.user_id := coalesce(v_auth_uid, new.user_id);

  if new.user_id is null then
    raise exception 'user_id ausente' using errcode = 'not_null_violation';
  end if;

  if v_auth_uid is not null then
    new.status := 'pending';
    new.paid_at := null;
    new.asaas_transfer_id := null;
  end if;

  new.method := pg_catalog.lower(pg_catalog.btrim(new.method));
  new.destination := pg_catalog.btrim(new.destination);

  if new.method is null or new.method not in ('pix','usdc') then
    raise exception 'metodo invalido' using errcode = 'check_violation';
  end if;

  if new.destination is null or new.destination = '' then
    raise exception 'destino obrigatorio' using errcode = 'check_violation';
  end if;

  update public.wallets
     set saldo_disponivel = saldo_disponivel - new.amount,
         saldo_travado = saldo_travado + new.amount,
         updated_at = pg_catalog.now()
   where user_id = new.user_id
     and saldo_disponivel >= new.amount
  returning saldo_disponivel, saldo_travado into v_disp, v_trav;

  if not found then
    raise exception 'saldo insuficiente' using errcode = 'check_violation';
  end if;

  insert into public.transactions
    (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
  values
    (new.user_id, 'withdraw', -new.amount, v_disp, 'saldo_disponivel', 'withdrawals', new.id, 'saque solicitado'),
    (new.user_id, 'withdraw', new.amount, v_trav, 'saldo_travado', 'withdrawals', new.id, 'valor travado');

  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.withdrawals_transicao()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_disp bigint;
  v_trav bigint;
begin
  if new.user_id is distinct from old.user_id
     or new.amount is distinct from old.amount
     or new.method is distinct from old.method
     or new.destination is distinct from old.destination then
    raise exception 'saque: user_id, amount, method e destination sao imutaveis'
      using errcode = 'check_violation';
  end if;

  if new.status is not distinct from old.status then
    return new;
  end if;

  if auth.uid() is not null then
    raise exception 'status do saque so muda pelo backend'
      using errcode = 'check_violation';
  end if;

  if not (
       (old.status = 'pending' and new.status in ('processing','failed'))
    or (old.status = 'processing' and new.status in ('paid','failed'))
    or (old.status = 'paid' and new.status = 'refunded')
  ) then
    raise exception 'transicao invalida: % -> %', old.status, new.status
      using errcode = 'check_violation';
  end if;

  -- processing: nada em carteira
  if new.status = 'processing' then
    new.paid_at := null;
    return new;
  end if;

  -- paid: consome o travado, o dinheiro saiu
  if new.status = 'paid' then
    new.paid_at := pg_catalog.now();

    update public.wallets
       set saldo_travado = saldo_travado - old.amount,
           updated_at = pg_catalog.now()
     where user_id = old.user_id
       and saldo_travado >= old.amount
    returning saldo_travado into v_trav;

    if not found then
      raise exception 'saldo travado insuficiente para liquidar saque'
        using errcode = 'check_violation';
    end if;

    insert into public.transactions
      (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
    values
      (old.user_id, 'withdraw', -old.amount, v_trav, 'saldo_travado', 'withdrawals', old.id, 'saque liquidado');

    return new;
  end if;

  -- failed: devolve travado para disponivel
  if new.status = 'failed' then
    new.paid_at := null;

    update public.wallets
       set saldo_travado = saldo_travado - old.amount,
           saldo_disponivel = saldo_disponivel + old.amount,
           updated_at = pg_catalog.now()
     where user_id = old.user_id
       and saldo_travado >= old.amount
    returning saldo_travado, saldo_disponivel into v_trav, v_disp;

    if not found then
      raise exception 'saldo travado insuficiente para estornar saque'
        using errcode = 'check_violation';
    end if;

    insert into public.transactions
      (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
    values
      (old.user_id, 'withdraw_refund', -old.amount, v_trav, 'saldo_travado', 'withdrawals', old.id, 'saque falhou, destravado'),
      (old.user_id, 'withdraw_refund', old.amount, v_disp, 'saldo_disponivel', 'withdrawals', old.id, 'saque falhou, devolvido');

    return new;
  end if;

  -- refunded (so a partir de paid): dinheiro ja saiu, volta para disponivel
  update public.wallets
     set saldo_disponivel = saldo_disponivel + old.amount,
         updated_at = pg_catalog.now()
   where user_id = old.user_id
  returning saldo_disponivel into v_disp;

  if not found then
    raise exception 'carteira ausente para o usuario' using errcode = 'check_violation';
  end if;

  insert into public.transactions
    (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
  values
    (old.user_id, 'withdraw_refund', old.amount, v_disp, 'saldo_disponivel', 'withdrawals', old.id, 'saque pago estornado');

  return new;
end;
$function$;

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

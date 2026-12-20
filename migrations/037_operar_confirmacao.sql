-- F-03: o trigger deposits_transicao barrava a troca de status em sessao autenticada
-- patch: a marca de sessao cryptal.operando libera a transicao pelo backend/RPC
-- base: definicao vigente em 011_deposito_abate_divida.sql
-- deposito novo abate a divida de refunds anteriores antes de creditar
create or replace function public.deposits_transicao()
 returns trigger
 language plpgsql
 security definer
 set search_path to ''
as $function$
declare
  v_saldo bigint;
  v_bps bigint;
  v_dias bigint;
  v_bonus bigint;
  v_has_bonus boolean;
  v_deb bigint;
  v_falta bigint;
  v_divida bigint;
  v_off bigint;
  v_resta bigint;
  r record;
begin
  if new.user_id is distinct from old.user_id
     or new.amount is distinct from old.amount
     or new.method is distinct from old.method then
    raise exception 'deposito: user_id, amount e method sao imutaveis'
      using errcode = 'check_violation';
  end if;

  if new.status is not distinct from old.status then
    return new;
  end if;

  if auth.uid() is not null
     and coalesce(pg_catalog.current_setting('cryptal.operando', true), '') <> 'on' then
    raise exception 'status do deposito so muda pelo backend'
      using errcode = 'check_violation';
  end if;

  if not (
       (old.status = 'pending' and new.status in ('confirmed','failed'))
    or (old.status = 'confirmed' and new.status = 'refunded')
  ) then
    raise exception 'transicao invalida: % -> %', old.status, new.status
      using errcode = 'check_violation';
  end if;

  if new.status = 'failed' then
    new.confirmed_at := null;
    return new;
  end if;

  if new.status = 'confirmed' then
    new.confirmed_at := pg_catalog.now();

    select w.saldo_disponivel into v_saldo
      from public.wallets as w
     where w.user_id = old.user_id
     for update;

    if not found then
      raise exception 'carteira ausente para o usuario' using errcode = 'check_violation';
    end if;

    perform 1 from public.wallet_debt as wd
     where wd.user_id = old.user_id and wd.settled_at is null
     for update;

    select coalesce(sum(wd.amount), 0) into v_divida
      from public.wallet_debt as wd
     where wd.user_id = old.user_id and wd.settled_at is null;

    v_off := least(v_divida, old.amount);

    update public.wallets
       set saldo_disponivel = saldo_disponivel + old.amount,
           updated_at = pg_catalog.now()
     where user_id = old.user_id
    returning saldo_disponivel into v_saldo;

    insert into public.transactions
      (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
    values
      (old.user_id, 'deposit', old.amount, v_saldo, 'saldo_disponivel', 'deposits', old.id, 'deposito confirmado');

    v_resta := least(v_divida, old.amount);
    v_off := v_resta;

    if v_resta > 0 then
      for r in
        select wd.id, wd.amount
          from public.wallet_debt as wd
         where wd.user_id = old.user_id and wd.settled_at is null
         order by wd.created_at, wd.id
      loop
        exit when v_off <= 0;

        if r.amount <= v_off then
          v_off := v_off - r.amount;
          update public.wallet_debt set settled_at = pg_catalog.now() where id = r.id;
        else
          update public.wallet_debt set amount = r.amount - v_off where id = r.id;
          v_off := 0;
        end if;
      end loop;

      update public.wallets
         set saldo_disponivel = saldo_disponivel - v_resta,
             updated_at = pg_catalog.now()
       where user_id = old.user_id
      returning saldo_disponivel into v_saldo;

      insert into public.transactions
        (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
      values
        (old.user_id, 'debt_settle', -v_resta, v_saldo, 'saldo_disponivel', 'deposits', old.id, 'divida de refund abatida');
    end if;

    if not exists (
         select 1 from public.deposits as d
          where d.user_id = old.user_id and d.status = 'confirmed' and d.id <> old.id
       )
       and not exists (
         select 1 from public.bonuses as b where b.user_id = old.user_id
       )
    then
      select s.value into v_bps from public.settings as s where s.key = 'bonus_first_deposit_bps';
      select s.value into v_dias from public.settings as s where s.key = 'bonus_lock_days';

      if v_bps is null or v_dias is null then
        raise exception 'settings de bonus ausentes' using errcode = 'check_violation';
      end if;

      v_bonus := (old.amount * v_bps + 5000) / 10000;

      update public.wallets
         set saldo_travado = saldo_travado + v_bonus,
             updated_at = pg_catalog.now()
       where user_id = old.user_id
      returning saldo_travado into v_saldo;

      insert into public.transactions
        (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
      values
        (old.user_id, 'bonus', v_bonus, v_saldo, 'saldo_travado', 'deposits', old.id, 'bonus primeiro deposito travado');

      insert into public.bonuses (user_id, amount, locked_until, deposit_id)
      values (old.user_id, v_bonus, pg_catalog.now() + pg_catalog.make_interval(days => v_dias::int), old.id);
    end if;

    return new;
  end if;

  -- refunded: trava o bonus antes da carteira, mesma ordem do worker
  select b.amount into v_bonus
    from public.bonuses as b
   where b.deposit_id = old.id and not b.unlocked
   for update;
  v_has_bonus := found;

  select w.saldo_disponivel into v_saldo
    from public.wallets as w
   where w.user_id = old.user_id
   for update;

  if not found then
    raise exception 'carteira ausente para o usuario' using errcode = 'check_violation';
  end if;

  v_deb := least(v_saldo, old.amount);
  v_falta := old.amount - v_deb;

  if v_deb > 0 then
    update public.wallets
       set saldo_disponivel = saldo_disponivel - v_deb,
           updated_at = pg_catalog.now()
     where user_id = old.user_id
    returning saldo_disponivel into v_saldo;
  end if;

  insert into public.transactions
    (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
  values
    (old.user_id, 'withdraw_refund', -v_deb, v_saldo, 'saldo_disponivel', 'deposits', old.id, 'deposito estornado');

  if v_falta > 0 then
    insert into public.wallet_debt (user_id, deposit_id, amount)
    values (old.user_id, old.id, v_falta);
  end if;

  if v_has_bonus then
    select w.saldo_travado into v_saldo
      from public.wallets as w
     where w.user_id = old.user_id
     for update;

    v_deb := least(coalesce(v_saldo, 0), v_bonus);
    v_falta := v_bonus - v_deb;

    if v_deb > 0 then
      update public.wallets
         set saldo_travado = saldo_travado - v_deb,
             updated_at = pg_catalog.now()
       where user_id = old.user_id
      returning saldo_travado into v_saldo;
    end if;

    insert into public.transactions
      (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
    values
      (old.user_id, 'bonus_unlock', -v_deb, v_saldo, 'saldo_travado', 'deposits', old.id, 'bonus estornado por refund');

    if v_falta > 0 then
      insert into public.wallet_debt (user_id, deposit_id, amount)
      values (old.user_id, old.id, v_falta);
    end if;

    delete from public.bonuses where deposit_id = old.id and not unlocked;
  end if;

  return new;
end;
$function$;

-- operar_disponivel: liga a marca de sessao antes de mudar o status
drop function if exists public.operar_disponivel(bigint);
create or replace function public.operar_disponivel(p_valor bigint default null)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare v_uid uuid; v_disp bigint; v_hold bigint; v_livre bigint; v_min bigint; v_valor bigint; v_d uuid;
begin
  v_uid := auth.uid();
  if v_uid is null then raise exception 'sem sessao' using errcode = 'not_null_violation'; end if;
  select coalesce(sum(h.amount),0) into v_hold from public.deposit_holds as h where h.user_id = v_uid and not h.released;
  select w.saldo_disponivel into v_disp from public.wallets as w where w.user_id = v_uid;
  if v_disp is null then raise exception 'carteira ausente'; end if;
  v_livre := v_disp - v_hold;
  select s.value into v_min from public.settings as s where s.key = 'min_deposit';
  v_valor := coalesce(p_valor, v_livre);
  if v_valor < coalesce(v_min, 20000) then raise exception 'minimo para operar: % centavos', coalesce(v_min,20000) using errcode = 'check_violation'; end if;
  if v_valor > v_livre then raise exception 'acima do disponivel: % centavos', v_livre using errcode = 'check_violation'; end if;
  perform pg_catalog.set_config('cryptal.operando', 'on', true);
  insert into public.deposits (user_id, amount, method) values (v_uid, v_valor, 'pix') returning id into v_d;
  update public.deposits set status = 'confirmed' where id = v_d;
  perform pg_catalog.set_config('cryptal.operando', '', true);
  return v_valor;
end $$;

revoke all on function public.operar_disponivel(bigint) from public, anon;
grant execute on function public.operar_disponivel(bigint) to authenticated, service_role;

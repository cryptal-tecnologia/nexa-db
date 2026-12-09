-- refund blindado: nunca deixa saldo negativo, residuo vira divida registada
create table if not exists public.wallet_debt (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  deposit_id uuid references public.deposits(id) on delete set null,
  amount bigint not null check (amount > 0),
  settled_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists wallet_debt_user_idx on public.wallet_debt (user_id) where settled_at is null;
alter table public.wallet_debt enable row level security;
drop policy if exists wallet_debt_select on public.wallet_debt;
create policy wallet_debt_select on public.wallet_debt for select to authenticated using (user_id = auth.uid());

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

  if auth.uid() is not null then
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

    update public.wallets
       set saldo_disponivel = saldo_disponivel + old.amount,
           updated_at = pg_catalog.now()
     where user_id = old.user_id
    returning saldo_disponivel into v_saldo;

    if not found then
      raise exception 'carteira ausente para o usuario' using errcode = 'check_violation';
    end if;

    insert into public.transactions
      (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
    values
      (old.user_id, 'deposit', old.amount, v_saldo, 'saldo_disponivel', 'deposits', old.id, 'deposito confirmado');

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

    insert into public.transactions
      (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
    values
      (old.user_id, 'withdraw_refund', -v_deb, v_saldo, 'saldo_disponivel', 'deposits', old.id, 'deposito estornado');
  end if;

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

      insert into public.transactions
        (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
      values
        (old.user_id, 'bonus_unlock', -v_deb, v_saldo, 'saldo_travado', 'deposits', old.id, 'bonus estornado por refund');
    end if;

    if v_falta > 0 then
      insert into public.wallet_debt (user_id, deposit_id, amount)
      values (old.user_id, old.id, v_falta);
    end if;

    delete from public.bonuses where deposit_id = old.id and not unlocked;
  end if;

  return new;
end;
$function$;

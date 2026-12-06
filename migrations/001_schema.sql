create schema if not exists extensions;

create extension if not exists pgcrypto with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

do $$ begin
  create type public.tx_type as enum ('deposit','withdraw','withdraw_refund','accrual','referral_n1','referral_n2','referral_n3','bonus','bonus_unlock','admin_credit','admin_debit');
exception when duplicate_object then null;
end $$;

create table if not exists settings (key text primary key, value bigint not null, updated_at timestamptz not null default now());
create table if not exists users (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  cpf text,
  asaas_customer_id text,
  pix_key text,
  ref_code text unique not null check (ref_code = upper(ref_code)),
  referred_by uuid references users(id) on delete set null,
  created_at timestamptz not null default now()
);
create table if not exists wallets (user_id uuid primary key references users(id) on delete cascade, saldo_disponivel bigint not null default 0 check (saldo_disponivel >= 0), saldo_travado bigint not null default 0 check (saldo_travado >= 0), saldo_comissao bigint not null default 0 check (saldo_comissao >= 0), updated_at timestamptz not null default now());
create table if not exists transactions (id uuid primary key default gen_random_uuid(), user_id uuid not null references users(id) on delete cascade, type public.tx_type not null, amount bigint not null, balance_after bigint not null, column_affected text not null check (column_affected in ('saldo_disponivel','saldo_travado','saldo_comissao')), ref_table text, ref_id uuid, note text, created_at timestamptz not null default now());
create table if not exists deposits (id uuid primary key default gen_random_uuid(), user_id uuid not null references users(id) on delete cascade, amount bigint not null check (amount > 0), method text not null check (method in ('pix','usdc')), status text not null default 'pending' check (status in ('pending','confirmed','failed','refunded')), external_reference text, asaas_payment_id text, tx_hash text, confirmed_at timestamptz, created_at timestamptz not null default now());
create table if not exists withdrawals (id uuid primary key default gen_random_uuid(), user_id uuid not null references users(id) on delete cascade, amount bigint not null check (amount > 0), method text not null default 'pix' check (method in ('pix','usdc')), destination text not null, status text not null default 'pending' check (status in ('pending','processing','paid','failed','refunded')), asaas_transfer_id text, requested_at timestamptz not null default now(), paid_at timestamptz);
create table if not exists referrals (id uuid primary key default gen_random_uuid(), referrer_id uuid not null references users(id) on delete cascade, referred_id uuid not null references users(id) on delete cascade, level int not null check (level between 1 and 3), amount bigint not null, deposit_id uuid references deposits(id) on delete set null, created_at timestamptz not null default now(), unique nulls not distinct (referrer_id, referred_id, level, deposit_id)
);

create table if not exists accrual_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  dia date not null,
  base bigint not null,
  rate_bps int not null,
  amount bigint not null,
  created_at timestamptz not null default now(),
  unique (user_id, dia)
);

create table if not exists bonuses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  amount bigint not null check (amount > 0),
  locked_until timestamptz not null,
  unlocked boolean not null default false,
  deposit_id uuid references deposits(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists reserve (
  id uuid primary key default gen_random_uuid(),
  day date not null unique,
  liability bigint not null,
  reserve_amount bigint not null,
  created_at timestamptz not null default now()
);

create or replace function public.users_protege_colunas()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id is distinct from old.id then raise exception 'id imutavel'; end if;
  if new.ref_code is distinct from old.ref_code then raise exception 'ref_code imutavel'; end if;
  if new.referred_by is distinct from old.referred_by then raise exception 'referred_by imutavel'; end if;
  new.email := pg_catalog.lower(pg_catalog.btrim(new.email));
  return new;
end;
$$;

drop trigger if exists users_protege on public.users;
create trigger users_protege
before update on public.users
for each row execute function public.users_protege_colunas();
create or replace function public.deposits_blindado()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_min bigint;
  v_auth_uid uuid;
begin
  select s.value into v_min
    from public.settings as s
   where s.key = 'min_deposit';

  if v_min is null then
    raise exception 'setting min_deposit ausente'
      using errcode = 'check_violation';
  end if;

  if new.amount is null or new.amount < v_min then
    raise exception 'deposito minimo: % centavos', v_min
      using errcode = 'check_violation';
  end if;

  v_auth_uid := auth.uid();
  new.user_id := coalesce(v_auth_uid, new.user_id);

  if new.user_id is null then
    raise exception 'user_id ausente' using errcode = 'not_null_violation';
  end if;

  if v_auth_uid is not null then
    new.status := 'pending';
    new.confirmed_at := null;
    new.asaas_payment_id := null;
    new.tx_hash := null;
  end if;

  new.method := pg_catalog.lower(pg_catalog.btrim(new.method));
  if new.method is null or new.method not in ('pix','usdc') then
    raise exception 'metodo invalido' using errcode = 'check_violation';
  end if;

  return new;
end;
$$;
drop trigger if exists deposits_blindado on public.deposits;
create trigger deposits_blindado
before insert on public.deposits
for each row execute function public.deposits_blindado();

create or replace function public.deposits_transicao()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_saldo bigint;
  v_bps bigint;
  v_dias bigint;
  v_bonus bigint;
  v_has_bonus boolean;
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

    -- bonus so no primeiro deposito confirmado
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

  -- Trava o bonus antes da carteira, na mesma ordem do worker de liberacao.
  select b.amount into v_bonus
    from public.bonuses as b
   where b.deposit_id = old.id and not b.unlocked
   for update;
  v_has_bonus := found;

  -- refunded
  update public.wallets
     set saldo_disponivel = saldo_disponivel - old.amount,
         updated_at = pg_catalog.now()
   where user_id = old.user_id
  returning saldo_disponivel into v_saldo;

  if not found then
    raise exception 'carteira ausente para o usuario' using errcode = 'check_violation';
  end if;

  insert into public.transactions
    (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
  values
    (old.user_id, 'withdraw_refund', old.amount, v_saldo, 'saldo_disponivel', 'deposits', old.id, 'deposito estornado');

  -- estorna o bonus vinculado, se ainda nao liberado
  if v_has_bonus then
    update public.wallets
       set saldo_travado = saldo_travado - v_bonus,
           updated_at = pg_catalog.now()
     where user_id = old.user_id
    returning saldo_travado into v_saldo;

    insert into public.transactions
      (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
    values
      (old.user_id, 'bonus_unlock', v_bonus, v_saldo, 'saldo_travado', 'deposits', old.id, 'bonus estornado por refund');

    delete from public.bonuses where deposit_id = old.id and not unlocked;
  end if;

  return new;
end;
$$;

drop trigger if exists deposits_transicao on public.deposits;
create trigger deposits_transicao
before update on public.deposits
for each row execute function public.deposits_transicao();

create or replace function public.withdrawals_blindado()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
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
    (new.user_id, 'withdraw', new.amount, v_disp, 'saldo_disponivel', 'withdrawals', new.id, 'saque solicitado'),
    (new.user_id, 'withdraw', new.amount, v_trav, 'saldo_travado', 'withdrawals', new.id, 'valor travado');

  return new;
end;
$$;
drop trigger if exists withdrawals_blindado on public.withdrawals;
create trigger withdrawals_blindado
before insert on public.withdrawals
for each row execute function public.withdrawals_blindado();

create or replace function public.withdrawals_transicao()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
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
      (old.user_id, 'withdraw', old.amount, v_trav, 'saldo_travado', 'withdrawals', old.id, 'saque liquidado');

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
      (old.user_id, 'withdraw_refund', old.amount, v_trav, 'saldo_travado', 'withdrawals', old.id, 'saque falhou, destravado'),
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
$$;

drop trigger if exists withdrawals_transicao on public.withdrawals;
create trigger withdrawals_transicao
before update on public.withdrawals
for each row execute function public.withdrawals_transicao();

create unique index if not exists users_asaas_customer_id_key
  on public.users (asaas_customer_id)
  where asaas_customer_id is not null;

create unique index if not exists users_cpf_key
  on public.users (cpf)
  where cpf is not null;

create index if not exists idx_tx_user_created on transactions (user_id, created_at desc);
create index if not exists idx_deposits_user on deposits (user_id, created_at desc);
create index if not exists idx_deposits_created on deposits (created_at desc);
create unique index if not exists deposits_asaas_payment_id_key
  on public.deposits (asaas_payment_id)
  where asaas_payment_id is not null;

create index if not exists deposits_external_reference_idx
  on public.deposits (external_reference)
  where external_reference is not null;

create index if not exists idx_withdrawals_status on withdrawals (status, requested_at);
create index if not exists idx_accrual_dia on accrual_log (dia);
create index if not exists idx_bonuses_user on bonuses (user_id, unlocked);

insert into settings (key, value) values
  ('min_deposit', 20000),
  ('min_withdraw', 5000),
  ('daily_rate_bps', 100),
  ('referral_n1_bps', 800),
  ('referral_n2_bps', 500),
  ('referral_n3_bps', 200),
  ('bonus_first_deposit_bps', 500),
  ('bonus_lock_days', 30),
  ('reserve_pct_bps', 2500),
  ('withdraw_sla_hours', 24)
on conflict (key) do nothing;

alter table settings enable row level security;
alter table users enable row level security;
alter table wallets enable row level security;
alter table transactions enable row level security;
alter table deposits enable row level security;
alter table withdrawals enable row level security;
alter table referrals enable row level security;
alter table accrual_log enable row level security;
alter table bonuses enable row level security;
alter table reserve enable row level security;

-- Supabase manages BYPASSRLS on its built-in service_role; it is not configured by this schema.
drop policy if exists "reserve_service_role_all" on reserve;
create policy "reserve_service_role_all" on reserve for all to service_role using (true) with check (true);

drop policy if exists "settings_read" on settings;
create policy "settings_read" on settings for select to anon, authenticated using (true);
drop policy if exists "users_self_select" on users;
create policy "users_self_select" on users for select to authenticated using (auth.uid() = id);
drop policy if exists "users_self_update" on users;
create policy "users_self_update" on users for update to authenticated using (auth.uid() = id) with check (auth.uid() = id);
drop policy if exists "wallets_self_select" on wallets;
create policy "wallets_self_select" on wallets for select to authenticated using (auth.uid() = user_id);
drop policy if exists "tx_self_select" on transactions;
create policy "tx_self_select" on transactions for select to authenticated using (auth.uid() = user_id);
drop policy if exists "deposits_self_select" on deposits;
create policy "deposits_self_select" on deposits for select to authenticated using (auth.uid() = user_id);
drop policy if exists "withdrawals_self_select" on withdrawals;
create policy "withdrawals_self_select" on withdrawals for select to authenticated using (auth.uid() = user_id);
drop policy if exists "referrals_self_select" on referrals;
create policy "referrals_self_select" on referrals for select to authenticated using (auth.uid() = referrer_id);
drop policy if exists "accrual_self_select" on accrual_log;
create policy "accrual_self_select" on accrual_log for select to authenticated using (auth.uid() = user_id);
drop policy if exists "bonuses_self_select" on bonuses;
create policy "bonuses_self_select" on bonuses for select to authenticated using (auth.uid() = user_id);
drop policy if exists "deposits_self_insert" on deposits;
create policy "deposits_self_insert" on deposits for insert to authenticated
with check (user_id = auth.uid());
drop policy if exists "deposits_self_update" on deposits;
create policy "deposits_self_update" on deposits for update to authenticated
using (user_id = auth.uid())
with check (user_id = auth.uid());

drop policy if exists "withdrawals_self_insert" on withdrawals;
create policy "withdrawals_self_insert" on withdrawals for insert to authenticated
with check (user_id = auth.uid() and amount > 0);
drop policy if exists "withdrawals_self_update" on withdrawals;
create policy "withdrawals_self_update" on withdrawals for update to authenticated
using (user_id = auth.uid())
with check (user_id = auth.uid());
grant usage on schema public to anon, authenticated, service_role;
revoke all on table public.settings, public.users, public.wallets, public.transactions, public.deposits, public.withdrawals, public.referrals, public.accrual_log, public.bonuses, public.reserve from anon, authenticated;
grant select on public.settings to anon, authenticated;
grant select on public.users, public.wallets, public.transactions, public.deposits, public.withdrawals, public.referrals, public.accrual_log, public.bonuses to authenticated;
grant update (email, cpf, pix_key) on public.users to authenticated;
grant insert (amount, method) on public.deposits to authenticated;
grant update (status) on public.deposits to authenticated;
grant insert (amount, method, destination) on public.withdrawals to authenticated;
grant update (status) on public.withdrawals to authenticated;
grant all on public.settings, public.users, public.wallets, public.transactions, public.deposits, public.withdrawals, public.referrals, public.accrual_log, public.bonuses, public.reserve to service_role;

create schema if not exists extensions;

create extension if not exists pgcrypto with schema extensions;
create extension if not exists pg_cron with schema pg_catalog;
create extension if not exists pg_net with schema extensions;

create type tx_type as enum ('deposit','withdraw','withdraw_refund','accrual','referral_n1','referral_n2','referral_n3','bonus','bonus_unlock','admin_credit','admin_debit');

create table if not exists settings (key text primary key, value bigint not null, updated_at timestamptz not null default now());
create table if not exists users (id uuid primary key references auth.users(id) on delete cascade, email text, cpf text, pix_key text, ref_code text unique not null, referred_by uuid references users(id) on delete set null, created_at timestamptz not null default now());
create table if not exists wallets (user_id uuid primary key references users(id) on delete cascade, saldo_disponivel bigint not null default 0 check (saldo_disponivel >= 0), saldo_travado bigint not null default 0 check (saldo_travado >= 0), saldo_comissao bigint not null default 0 check (saldo_comissao >= 0), updated_at timestamptz not null default now());
create table if not exists transactions (id uuid primary key default gen_random_uuid(), user_id uuid not null references users(id) on delete cascade, type tx_type not null, amount bigint not null, balance_after bigint not null, column_affected text not null check (column_affected in ('saldo_disponivel','saldo_travado','saldo_comissao')), ref_table text, ref_id uuid, note text, created_at timestamptz not null default now());
create table if not exists deposits (id uuid primary key default gen_random_uuid(), user_id uuid not null references users(id) on delete cascade, amount bigint not null check (amount > 0), method text not null check (method in ('pix','usdc')), status text not null default 'pending' check (status in ('pending','confirmed','failed','refunded')), external_reference text, asaas_payment_id text, tx_hash text, confirmed_at timestamptz, created_at timestamptz not null default now());
create table if not exists withdrawals (id uuid primary key default gen_random_uuid(), user_id uuid not null references users(id) on delete cascade, amount bigint not null check (amount > 0), method text not null default 'pix' check (method in ('pix','usdc')), destination text not null, status text not null default 'pending' check (status in ('pending','processing','paid','failed','refunded')), asaas_transfer_id text, requested_at timestamptz not null default now(), paid_at timestamptz);
create table if not exists referrals (id uuid primary key default gen_random_uuid(), referrer_id uuid not null references users(id) on delete cascade, referred_id uuid not null references users(id) on delete cascade, level int not null check (level between 1 and 3), amount bigint not null, deposit_id uuid references deposits(id) on delete set null, created_at timestamptz not null default now(), unique (referrer_id, referred_id, level, deposit_id)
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
  amount bigint not null,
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

create index if not exists idx_tx_user_created on transactions (user_id, created_at desc);
create index if not exists idx_deposits_user on deposits (user_id, created_at desc);
create index if not exists idx_deposits_created on deposits (created_at desc);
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
create policy "reserve_service_role_all" on reserve for all to service_role using (true) with check (true);

create policy "settings_read" on settings for select to anon, authenticated using (true);
create policy "users_self_select" on users for select to authenticated using (auth.uid() = id);
create policy "users_self_update" on users for update to authenticated using (auth.uid() = id);
create policy "wallets_self_select" on wallets for select to authenticated using (auth.uid() = user_id);
create policy "tx_self_select" on transactions for select to authenticated using (auth.uid() = user_id);
create policy "deposits_self_select" on deposits for select to authenticated using (auth.uid() = user_id);
create policy "withdrawals_self_select" on withdrawals for select to authenticated using (auth.uid() = user_id);
create policy "referrals_self_select" on referrals for select to authenticated using (auth.uid() = referrer_id);
create policy "accrual_self_select" on accrual_log for select to authenticated using (auth.uid() = user_id);
create policy "bonuses_self_select" on bonuses for select to authenticated using (auth.uid() = user_id);
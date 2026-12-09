-- impede divida aberta duplicada por deposito; 014
create unique index if not exists wallet_debt_deposito_aberto_uidx
  on public.wallet_debt (deposit_id) where settled_at is null;
drop index if exists public.wallet_debt_user_idx;

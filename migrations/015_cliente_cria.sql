-- 015: cliente cria deposito/saque; so o backend transita estado
grant insert on public.deposits to authenticated;
grant insert on public.withdrawals to authenticated;
drop policy if exists deposits_self_update on public.deposits;
drop policy if exists withdrawals_self_update on public.withdrawals;
revoke all on public.wallet_debt from anon;
revoke all on public.schema_migrations from anon;

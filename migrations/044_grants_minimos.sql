-- F-08: grants amplos herdados dos default privileges do schema
-- anon e authenticated tinham escrita sem policy permissiva correspondente
-- leitura direta pelo front: apenas deposit_holds (dashboard.html:242, saque.html:94)
-- email_codigos: a Edge Function email-codigo usa service_role
-- policies e RLS intocadas

revoke insert, update, delete on public.deposit_holds from anon, authenticated;
revoke insert, update, delete on public.email_codigos from anon, authenticated;
revoke insert, update, delete on public.wallet_debt from authenticated;
revoke insert, update, delete on public.schema_migrations from anon, authenticated;

revoke select on public.email_codigos from anon, authenticated;
revoke select on public.wallet_debt from authenticated;
revoke select on public.schema_migrations from anon, authenticated;

revoke all on public.wallet_debt from anon;
revoke all on public.schema_migrations from anon;

grant select on public.deposit_holds to anon, authenticated;

grant select on public.deposit_holds, public.email_codigos, public.wallet_debt, public.schema_migrations to service_role;

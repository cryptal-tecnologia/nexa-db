-- F-08 (residual): anon nao precisa ler deposit_holds; inerte por RLS, mas fora do minimo privilegio
revoke select on public.deposit_holds from anon;

-- authenticated segue lendo: dashboard.html e saque.html dependem da tabela
grant select on public.deposit_holds to authenticated;
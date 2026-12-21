-- F-08b: a 044 revogou o select de deposit_holds do authenticated
-- o front le a tabela direto pelo REST com JWT (dashboard.html:242, saque.html:94)
-- anon ja tinha select desde a 044; agora so o authenticated volta

grant select on public.deposit_holds to authenticated;

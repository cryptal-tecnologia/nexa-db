-- 055: remove o residuo deixado por tests/test-conc.js
-- o teste cria conta t-conc-<timestamp>@exemplo.pt, deposita, saca e estorna duas vezes
-- para forcar a corrida de deposits_transicao, mas nunca limpava no fim
-- sobrava usuario, carteira, depositos, saque e wallet_debt aberta de 50000 por execucao
-- public.cobertura_bps() conta saques paid e estornos pix, entao o residuo derrubava o caixa medido
-- a limpeza e segura: auth.users -> public.users -> filhas e tudo ON DELETE CASCADE
-- nao toca em wallet_debt antes porque o cascade da conta ja remove as linhas do usuario
-- idempotente: rodar de novo nao acha nada e nao falha

delete from auth.users as a
 where a.email like 't-conc%';

-- cobre eventual public.users orfao sem auth.users correspondente
-- (wallet_debt, wallets, deposits, withdrawals e o resto caem por cascade a partir de public.users)
delete from public.users as u
 where u.email like 't-conc%';

do $$
declare
  v_users bigint;
  v_debts bigint;
begin
  select count(*) into v_users from auth.users where email like 't-conc%';
  select count(*) into v_debts
    from public.wallet_debt as d
    join public.users as u on u.id = d.user_id
   where u.email like 't-conc%'
     and d.settled_at is null;

  if v_users <> 0 or v_debts <> 0 then
    raise exception 'residuo t-conc permaneceu: % usuarios, % dividas abertas', v_users, v_debts;
  end if;
end;
$$;
-- tests/test_liberar_bonus.sql  (rodar com rollback)
-- A: travado suficiente -> libera e grava 2 linhas de ledger
-- B: travado insuficiente -> mantem travado, nao marca unlocked, nao grava ledger
-- C: nao vencido -> intocado

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 't-free-a@exemplo.local'),
  ('00000000-0000-0000-0000-0000000000b1', 't-free-b@exemplo.local'),
  ('00000000-0000-0000-0000-0000000000c1', 't-free-c@exemplo.local');

update public.wallets set saldo_travado = 3000 where user_id = '00000000-0000-0000-0000-0000000000a1';
update public.wallets set saldo_travado = 100  where user_id = '00000000-0000-0000-0000-0000000000b1';
update public.wallets set saldo_travado = 3000 where user_id = '00000000-0000-0000-0000-0000000000c1';

insert into public.bonuses (id, user_id, amount, locked_until, unlocked) values
  ('00000000-0000-0000-0000-0000000000a2', '00000000-0000-0000-0000-0000000000a1', 2500, now() - interval '1 day', false),
  ('00000000-0000-0000-0000-0000000000b2', '00000000-0000-0000-0000-0000000000b1', 2500, now() - interval '1 day', false),
  ('00000000-0000-0000-0000-0000000000c2', '00000000-0000-0000-0000-0000000000c1', 2500, now() + interval '1 day', false);

do $$
declare v_n int;
begin
  v_n := public.liberar_bonus_vencidos();

  if v_n <> 1 then
    raise exception 'esperava 1 liberacao, veio %', v_n;
  end if;

  if not exists (select 1 from public.bonuses where id = '00000000-0000-0000-0000-0000000000a2' and unlocked) then
    raise exception 'caso A nao foi marcado unlocked';
  end if;

  if (select saldo_travado from public.wallets where user_id = '00000000-0000-0000-0000-0000000000a1') <> 500 then
    raise exception 'caso A saldo_travado errado';
  end if;

  if (select saldo_disponivel from public.wallets where user_id = '00000000-0000-0000-0000-0000000000a1') <> 2500 then
    raise exception 'caso A saldo_disponivel errado';
  end if;

  if (select count(*) from public.transactions where ref_id = '00000000-0000-0000-0000-0000000000a2' and type = 'bonus_unlock') <> 2 then
    raise exception 'caso A ledger incompleto';
  end if;

  if exists (select 1 from public.bonuses where id = '00000000-0000-0000-0000-0000000000b2' and unlocked) then
    raise exception 'caso B foi marcado unlocked com travado insuficiente';
  end if;

  if (select saldo_travado from public.wallets where user_id = '00000000-0000-0000-0000-0000000000b1') <> 100 then
    raise exception 'caso B mexeu no saldo_travado';
  end if;

  if exists (select 1 from public.transactions where ref_id = '00000000-0000-0000-0000-0000000000b2') then
    raise exception 'caso B gravou ledger sem liberar';
  end if;

  if exists (select 1 from public.bonuses where id = '00000000-0000-0000-0000-0000000000c2' and unlocked) then
    raise exception 'caso C (nao vencido) foi liberado';
  end if;

  if (select saldo_travado from public.wallets where user_id = '00000000-0000-0000-0000-0000000000c1') <> 3000 then
    raise exception 'caso C mexeu no saldo';
  end if;

  raise notice 'TODOS OS CASOS PASSARAM';
end $$;

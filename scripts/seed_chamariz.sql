-- ============================================================
-- ATENCAO: script de execucao MANUAL. Nao e migration.
-- Escreve direto em producao (projeto Supabase hmxytbtreyhqlwcugfsg).
-- Nao entra em supabase db push; rodar na mao, com begin/rollback se quiser testar.
-- ============================================================

do $$
declare
  u record;
  bal bigint := 0;
  amt bigint;
  i int;
  base timestamptz := '2026-10-21T06:00:00Z';
begin
  for u in select id, email from public.users where email in ('joao123@gmail.com','miguel123242000@gmail.com') loop
    insert into public.transactions(user_id,type,amount,balance_after,column_affected,note,created_at) values
      (u.id,'deposit',600000,600000,'saldo_disponivel','Aporte via PIX','2026-09-20T13:22:00Z'),
      (u.id,'deposit',450000,1050000,'saldo_disponivel','Aporte via PIX','2026-09-27T18:47:00Z'),
      (u.id,'deposit',321200,1371200,'saldo_disponivel','Aporte via PIX','2026-10-06T10:31:00Z'),
      (u.id,'deposit',200000,1571200,'saldo_disponivel','Aporte via PIX','2026-10-19T20:05:00Z');
    bal := 1571200;
    for i in 1..56 loop
      amt := round(bal*0.01);
      bal := bal + amt;
      insert into public.transactions(user_id,type,amount,balance_after,column_affected,note,created_at) values (u.id,'accrual',amt,bal,'saldo_disponivel','Rendimento do ciclo', base + (i||' days')::interval);
    end loop;
    amt := 2743589 - bal;
    if amt <> 0 then
      bal := bal + amt;
      insert into public.transactions(user_id,type,amount,balance_after,column_affected,note,created_at) values (u.id,'accrual',amt,bal,'saldo_disponivel','Rendimento do ciclo','2026-12-17T06:00:00Z');
    end if;
    insert into public.wallets(user_id,saldo_disponivel) values (u.id,bal) on conflict (user_id) do update set saldo_disponivel = excluded.saldo_disponivel, updated_at = now();
    raise notice 'ok % -> %', u.email, bal;
  end loop;
end $$;

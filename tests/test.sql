\set ON_ERROR_STOP on
begin;

create temporary table _test_temp_schema_init (id integer);
drop table _test_temp_schema_init;

create function pg_temp.assert_true(p_ok boolean, p_message text)
returns void
language plpgsql
as $$
begin
  if p_ok is distinct from true then
    raise exception 'assertion failed: %', p_message;
  end if;
end;
$$;

-- A) Estrutura, RLS e grants m??nimos.
select pg_temp.assert_true(
  (select count(*) = 10 from pg_tables where schemaname = 'public' and rowsecurity),
  'RLS deve estar ativa nas dez tabelas publicas'
);
select pg_temp.assert_true(
  (select count(*) = 0 from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = 'public' and c.relforcerowsecurity),
  'RLS nao deve estar em FORCE'
);
select pg_temp.assert_true(has_table_privilege('authenticated', 'public.wallets', 'select'), 'authenticated precisa de SELECT em wallets');
select pg_temp.assert_true(has_table_privilege('authenticated', 'public.transactions', 'select'), 'authenticated precisa de SELECT em transactions');
select pg_temp.assert_true(has_column_privilege('authenticated', 'public.deposits', 'status', 'insert') = false, 'cliente nao pode enviar status no INSERT de deposits');
select pg_temp.assert_true(
  (select count(*) = 1 from cron.job where jobname = 'cryptal-liberar-bonus'),
  'job de liberacao de bonus deve estar agendado uma vez'
);

-- B) Cadastro cria perfil/carteira e associa a indicacao.
insert into auth.users
  (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_user_meta_data)
values
  ('00000000-0000-0000-0000-000000000000', '11111111-1111-1111-1111-111111111111', 'authenticated', 'authenticated', 'a@test.invalid', 'x', now(), now(), now(), '{}');

select ref_code from public.users where id = '11111111-1111-1111-1111-111111111111' \gset

insert into auth.users
  (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, created_at, updated_at, raw_user_meta_data)
values
  ('00000000-0000-0000-0000-000000000000', '22222222-2222-2222-2222-222222222222', 'authenticated', 'authenticated', 'b@test.invalid', 'x', now(), now(), now(), jsonb_build_object('codigo_indicacao', :'ref_code'));

select pg_temp.assert_true(
  (select count(*) = 1 from public.users
    where id = '22222222-2222-2222-2222-222222222222'
      and referred_by = '11111111-1111-1111-1111-111111111111'),
  'codigo de indicacao deve preencher referred_by'
);
select pg_temp.assert_true((select count(*) = 2 from public.wallets), 'cada usuario deve receber uma carteira');

-- C) Cliente autenticado: minimo, RLS e status controlado pelo backend.
set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';

do $$
declare
  v_bloqueado boolean := false;
begin
  begin
    insert into public.deposits (amount, method) values (19999, 'pix');
  exception when check_violation then
    v_bloqueado := true;
  end;
  if not v_bloqueado then raise exception 'min_deposit nao aplicado'; end if;
end;
$$;

insert into public.deposits (amount, method) values (20000, 'pix');

do $$
declare
  v_bloqueado boolean := false;
begin
  begin
    update public.deposits
       set status = 'confirmed'
     where user_id = '11111111-1111-1111-1111-111111111111'
       and status = 'pending';
  exception when check_violation then
    v_bloqueado := true;
  end;
  if not v_bloqueado then raise exception 'cliente conseguiu alterar status do deposito'; end if;
end;
$$;

do $$
begin
  if exists (select 1 from public.wallets where user_id = '22222222-2222-2222-2222-222222222222') then
    raise exception 'RLS nao ocultou a carteira de outro usuario';
  end if;
end;
$$;

reset role;
reset request.jwt.claims;

-- D) Webhook confirma apenas uma vez; bonus vence e e liberado uma vez.
update public.deposits
   set status = 'confirmed'
 where user_id = '11111111-1111-1111-1111-111111111111'
   and status = 'pending';

update public.deposits
   set status = 'confirmed'
 where user_id = '11111111-1111-1111-1111-111111111111'
   and status = 'confirmed';

select pg_temp.assert_true(
  (select saldo_disponivel = 20000 and saldo_travado = 1000 from public.wallets where user_id = '11111111-1111-1111-1111-111111111111'),
  'confirmacao duplicada nao pode creditar deposito ou bonus duas vezes'
);
select pg_temp.assert_true(
  (select count(*) = 1 from public.transactions where user_id = '11111111-1111-1111-1111-111111111111' and type = 'deposit'),
  'deve haver uma unica transacao de deposito'
);

update public.bonuses
   set locked_until = now() - interval '1 minute'
 where user_id = '11111111-1111-1111-1111-111111111111'
   and not unlocked;

select pg_temp.assert_true(public.liberar_bonus_vencidos() = 1, 'worker deve informar uma liberacao bem-sucedida');
select pg_temp.assert_true(
  (select saldo_disponivel = 21000 and saldo_travado = 0 from public.wallets where user_id = '11111111-1111-1111-1111-111111111111'),
  'bonus vencido deve migrar de travado para disponivel'
);
select pg_temp.assert_true(
  (select unlocked from public.bonuses where user_id = '11111111-1111-1111-1111-111111111111' and amount = 1000),
  'bonus liberado deve ficar marcado como unlocked'
);

-- Se a carteira nao tiver saldo travado suficiente, marca o bonus como tratado sem creditar.
insert into public.bonuses (user_id, amount, locked_until)
values ('11111111-1111-1111-1111-111111111111', 2000, now() - interval '1 minute');
select pg_temp.assert_true(public.liberar_bonus_vencidos() = 0, 'bonus sem lastro nao deve contar como liberado');
select pg_temp.assert_true(
  (select unlocked from public.bonuses where user_id = '11111111-1111-1111-1111-111111111111' and amount = 2000),
  'bonus sem saldo travado deve ser marcado para nao entrar em loop'
);

-- E) Saques: bloqueio do saldo, liquidacao, estorno e falha.
set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';


do $$
declare v_bloqueado boolean := false;
begin
  begin
    insert into public.withdrawals (amount, method, destination) values (5000, 'pix', 'chave-teste');
  exception when check_violation then v_bloqueado := true;
  end;
  if not v_bloqueado then raise exception 'saque deveria estar bloqueado por valor em operacao'; end if;
end;
$$;
update public.deposit_holds set released = true;
do $$
declare
  v_bloqueado boolean := false;
begin
  begin
    insert into public.withdrawals (amount, method, destination) values (4999, 'pix', 'chave-teste');
  exception when check_violation then
    v_bloqueado := true;
  end;
  if not v_bloqueado then raise exception 'min_withdraw nao aplicado'; end if;
end;
$$;

insert into public.withdrawals (amount, method, destination) values (5000, 'pix', 'chave-teste');

do $$
declare
  v_bloqueado boolean := false;
begin
  begin
    update public.withdrawals
       set status = 'failed'
     where user_id = '11111111-1111-1111-1111-111111111111'
       and status = 'pending';
  exception when check_violation then
    v_bloqueado := true;
  end;
  if not v_bloqueado then raise exception 'cliente conseguiu alterar status do saque'; end if;
end;
$$;

reset role;
reset request.jwt.claims;

select pg_temp.assert_true(
  (select saldo_disponivel = 16000 and saldo_travado = 5000 from public.wallets where user_id = '11111111-1111-1111-1111-111111111111'),
  'pedido de saque deve travar saldo disponivel'
);

update public.withdrawals set status = 'processing'
 where user_id = '11111111-1111-1111-1111-111111111111' and status = 'pending';
select pg_temp.assert_true(
  (select saldo_disponivel = 16000 and saldo_travado = 5000 from public.wallets where user_id = '11111111-1111-1111-1111-111111111111'),
  'processing nao deve mexer na carteira'
);

update public.withdrawals set status = 'paid'
 where user_id = '11111111-1111-1111-1111-111111111111' and status = 'processing';
select pg_temp.assert_true(
  (select saldo_disponivel = 16000 and saldo_travado = 0 from public.wallets where user_id = '11111111-1111-1111-1111-111111111111'),
  'paid deve consumir o saldo travado'
);

update public.withdrawals set status = 'refunded'
 where user_id = '11111111-1111-1111-1111-111111111111' and status = 'paid';
select pg_temp.assert_true(
  (select saldo_disponivel = 21000 and saldo_travado = 0 from public.wallets where user_id = '11111111-1111-1111-1111-111111111111'),
  'refunded deve devolver o valor pago ao saldo disponivel'
);

set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';
insert into public.withdrawals (amount, method, destination) values (5000, 'pix', 'chave-teste');
reset role;
reset request.jwt.claims;

update public.withdrawals set status = 'failed'
 where user_id = '11111111-1111-1111-1111-111111111111' and status = 'pending';
select pg_temp.assert_true(
  (select saldo_disponivel = 21000 and saldo_travado = 0 from public.wallets where user_id = '11111111-1111-1111-1111-111111111111'),
  'failed deve devolver o saldo travado ao disponivel'
);

-- F) Estorno de deposito trava primeiro o bonus e desfaz carteira e bonus.
insert into public.deposits (user_id, amount, method)
values ('22222222-2222-2222-2222-222222222222', 20000, 'pix');
update public.deposits set status = 'confirmed'
 where user_id = '22222222-2222-2222-2222-222222222222' and status = 'pending';
select pg_temp.assert_true(
  (select saldo_disponivel = 20000 and saldo_travado = 1000 from public.wallets where user_id = '22222222-2222-2222-2222-222222222222'),
  'segundo usuario deve receber deposito e bonus travado'
);

update public.deposits set status = 'refunded'
 where user_id = '22222222-2222-2222-2222-222222222222' and status = 'confirmed';
select pg_temp.assert_true(
  (select saldo_disponivel = 0 and saldo_travado = 0 from public.wallets where user_id = '22222222-2222-2222-2222-222222222222'),
  'estorno deve retirar deposito e bonus ainda travado'
);
select pg_temp.assert_true(
  (select count(*) = 0 from public.bonuses where user_id = '22222222-2222-2222-2222-222222222222'),
  'bonus travado vinculado ao deposito estornado deve ser removido'
);

rollback;

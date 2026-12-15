-- backup nexa-db 2026-12-07T03-28-48-302Z
-- commit: a183519cdb7b5e63414a2bffe472f813b44ad760
-- executar com psql numa base vazia: psql -f schema.sql
begin;
set client_min_messages = warning;
create extension if not exists pgcrypto;

create table accrual_log (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  dia date not null,
  base bigint not null,
  rate_bps integer not null,
  amount bigint not null,
  created_at timestamp with time zone default now() not null
);
create table bonuses (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  amount bigint not null,
  locked_until timestamp with time zone not null,
  unlocked boolean default false not null,
  deposit_id uuid,
  created_at timestamp with time zone default now() not null
);
create table deposits (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  amount bigint not null,
  method text not null,
  status text default 'pending'::text not null,
  external_reference text,
  asaas_payment_id text,
  tx_hash text,
  confirmed_at timestamp with time zone,
  created_at timestamp with time zone default now() not null
);
create table referrals (
  id uuid default gen_random_uuid() not null,
  referrer_id uuid not null,
  referred_id uuid not null,
  level integer not null,
  amount bigint not null,
  deposit_id uuid,
  created_at timestamp with time zone default now() not null
);
create table reserve (
  id uuid default gen_random_uuid() not null,
  day date not null,
  liability bigint not null,
  reserve_amount bigint not null,
  created_at timestamp with time zone default now() not null
);
create table schema_migrations (
  version text not null,
  applied_at timestamp with time zone default now() not null
);
create table settings (
  key text not null,
  value bigint not null,
  updated_at timestamp with time zone default now() not null
);
create table transactions (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  type tx_type not null,
  amount bigint not null,
  balance_after bigint not null,
  column_affected text not null,
  ref_table text,
  ref_id uuid,
  note text,
  created_at timestamp with time zone default now() not null
);
create table users (
  id uuid not null,
  email text,
  cpf text,
  pix_key text,
  ref_code text not null,
  referred_by uuid,
  created_at timestamp with time zone default now() not null,
  asaas_customer_id text
);
create table wallets (
  user_id uuid not null,
  saldo_disponivel bigint default 0 not null,
  saldo_travado bigint default 0 not null,
  saldo_comissao bigint default 0 not null,
  updated_at timestamp with time zone default now() not null
);
create table withdrawals (
  id uuid default gen_random_uuid() not null,
  user_id uuid not null,
  amount bigint not null,
  method text default 'pix'::text not null,
  destination text not null,
  status text default 'pending'::text not null,
  asaas_transfer_id text,
  requested_at timestamp with time zone default now() not null,
  paid_at timestamp with time zone
);

alter table settings add constraint settings_pkey PRIMARY KEY (key);
alter table users add constraint users_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table users add constraint users_pkey PRIMARY KEY (id);
alter table users add constraint users_ref_code_key UNIQUE (ref_code);
alter table users add constraint users_referred_by_fkey FOREIGN KEY (referred_by) REFERENCES users(id) ON DELETE SET NULL;
alter table wallets add constraint wallets_pkey PRIMARY KEY (user_id);
alter table wallets add constraint wallets_saldo_comissao_check CHECK ((saldo_comissao >= 0));
alter table wallets add constraint wallets_saldo_disponivel_check CHECK ((saldo_disponivel >= 0));
alter table wallets add constraint wallets_saldo_travado_check CHECK ((saldo_travado >= 0));
alter table wallets add constraint wallets_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
alter table transactions add constraint transactions_column_affected_check CHECK ((column_affected = ANY (ARRAY['saldo_disponivel'::text, 'saldo_travado'::text, 'saldo_comissao'::text])));
alter table transactions add constraint transactions_pkey PRIMARY KEY (id);
alter table transactions add constraint transactions_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
alter table deposits add constraint deposits_amount_check CHECK ((amount > 0));
alter table deposits add constraint deposits_method_check CHECK ((method = ANY (ARRAY['pix'::text, 'usdc'::text])));
alter table deposits add constraint deposits_pkey PRIMARY KEY (id);
alter table deposits add constraint deposits_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'failed'::text, 'refunded'::text])));
alter table deposits add constraint deposits_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
alter table withdrawals add constraint withdrawals_amount_check CHECK ((amount > 0));
alter table withdrawals add constraint withdrawals_method_check CHECK ((method = ANY (ARRAY['pix'::text, 'usdc'::text])));
alter table withdrawals add constraint withdrawals_pkey PRIMARY KEY (id);
alter table withdrawals add constraint withdrawals_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'processing'::text, 'paid'::text, 'failed'::text, 'refunded'::text])));
alter table withdrawals add constraint withdrawals_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
alter table referrals add constraint referrals_deposit_id_fkey FOREIGN KEY (deposit_id) REFERENCES deposits(id) ON DELETE SET NULL;
alter table referrals add constraint referrals_level_check CHECK (((level >= 1) AND (level <= 3)));
alter table referrals add constraint referrals_pkey PRIMARY KEY (id);
alter table referrals add constraint referrals_referred_id_fkey FOREIGN KEY (referred_id) REFERENCES users(id) ON DELETE CASCADE;
alter table referrals add constraint referrals_referrer_id_fkey FOREIGN KEY (referrer_id) REFERENCES users(id) ON DELETE CASCADE;
alter table referrals add constraint referrals_referrer_id_referred_id_level_deposit_id_key UNIQUE (referrer_id, referred_id, level, deposit_id);
alter table accrual_log add constraint accrual_log_pkey PRIMARY KEY (id);
alter table accrual_log add constraint accrual_log_user_id_dia_key UNIQUE (user_id, dia);
alter table accrual_log add constraint accrual_log_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
alter table bonuses add constraint bonuses_deposit_id_fkey FOREIGN KEY (deposit_id) REFERENCES deposits(id) ON DELETE SET NULL;
alter table bonuses add constraint bonuses_pkey PRIMARY KEY (id);
alter table bonuses add constraint bonuses_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
alter table reserve add constraint reserve_day_key UNIQUE (day);
alter table reserve add constraint reserve_pkey PRIMARY KEY (id);
alter table schema_migrations add constraint schema_migrations_pkey PRIMARY KEY (version);


CREATE OR REPLACE FUNCTION public.accrual_diario()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_dia date := (pg_catalog.now() at time zone 'America/Sao_Paulo')::date;
  v_bps bigint;
  v_n int := 0;
  v_base bigint;
  v_amount bigint;
  v_saldo bigint;
  v_log_id uuid;
  r record;
begin
  select s.value into v_bps from public.settings as s where s.key = 'daily_rate_bps';
  if v_bps is null then
    raise exception 'setting daily_rate_bps ausente' using errcode = 'check_violation';
  end if;

  for r in
    select w.user_id, w.saldo_disponivel as base
      from public.wallets as w
     where w.saldo_disponivel > 0
       and not exists (
         select 1 from public.accrual_log as a
          where a.user_id = w.user_id and a.dia = v_dia
       )
     order by w.user_id
     for update skip locked
  loop
    v_base := r.base;
    v_amount := (v_base * v_bps + 5000) / 10000;

    if v_amount < 1 then
      continue;
    end if;

    v_log_id := null;

    insert into public.accrual_log (user_id, dia, base, rate_bps, amount)
    values (r.user_id, v_dia, v_base, v_bps::int, v_amount)
    on conflict (user_id, dia) do nothing
    returning id into v_log_id;

    if v_log_id is null then
      continue;
    end if;

    update public.wallets
       set saldo_disponivel = saldo_disponivel + v_amount,
           updated_at = pg_catalog.now()
     where user_id = r.user_id
    returning saldo_disponivel into v_saldo;

    insert into public.transactions
      (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
    values
      (r.user_id, 'accrual', v_amount, v_saldo, 'saldo_disponivel', 'accrual_log', v_log_id, 'rendimento diario');

    v_n := v_n + 1;
  end loop;

  return v_n;
end;
$function$;

CREATE OR REPLACE FUNCTION public.deposits_blindado()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_min bigint;
  v_auth_uid uuid;
begin
  select s.value into v_min
    from public.settings as s
   where s.key = 'min_deposit';

  if v_min is null then
    raise exception 'setting min_deposit ausente'
      using errcode = 'check_violation';
  end if;

  if new.amount is null or new.amount < v_min then
    raise exception 'deposito minimo: % centavos', v_min
      using errcode = 'check_violation';
  end if;

  v_auth_uid := auth.uid();
  new.user_id := coalesce(v_auth_uid, new.user_id);

  if new.user_id is null then
    raise exception 'user_id ausente' using errcode = 'not_null_violation';
  end if;

  if v_auth_uid is not null then
    new.status := 'pending';
    new.confirmed_at := null;
    new.asaas_payment_id := null;
    new.tx_hash := null;
  end if;

  new.method := pg_catalog.lower(pg_catalog.btrim(new.method));
  if new.method is null or new.method not in ('pix','usdc') then
    raise exception 'metodo invalido' using errcode = 'check_violation';
  end if;

  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.deposits_referral()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_referrer uuid;
  v_level int := 0;
  v_bps bigint;
  v_amount bigint;
  v_saldo bigint;
  v_new_id uuid;
begin
  if not (new.status = 'confirmed' and old.status = 'pending') then
    return null;
  end if;

  select u.referred_by into v_referrer
    from public.users as u
   where u.id = new.user_id;

  while v_referrer is not null and v_level < 3 loop
    v_level := v_level + 1;

    select s.value into v_bps
      from public.settings as s
     where s.key = 'referral_n' || v_level || '_bps';

    if coalesce(v_bps, 0) > 0 then
      v_amount := (new.amount * v_bps + 5000) / 10000;

      if v_amount >= 1 then
        v_new_id := null;

        insert into public.referrals (referrer_id, referred_id, level, amount, deposit_id)
        values (v_referrer, new.user_id, v_level, v_amount, new.id)
        on conflict (referrer_id, referred_id, level, deposit_id) do nothing
        returning id into v_new_id;

        if v_new_id is not null then
          update public.wallets
             set saldo_disponivel = saldo_disponivel + v_amount,
                 updated_at = pg_catalog.now()
           where user_id = v_referrer
          returning saldo_disponivel into v_saldo;

          if v_saldo is null then
            delete from public.referrals where id = v_new_id;
          else
            insert into public.transactions
              (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
            values
              (v_referrer, ('referral_n' || v_level)::public.tx_type, v_amount, v_saldo,
               'saldo_disponivel', 'referrals', v_new_id, 'comissao nivel ' || v_level);
          end if;
        end if;
      end if;
    end if;

    select u.referred_by into v_referrer
      from public.users as u
     where u.id = v_referrer;
  end loop;

  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.deposits_referral_estorno()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r record;
  v_saldo bigint;
  v_deb bigint;
begin
  if not (new.status = 'refunded' and old.status = 'confirmed') then
    return null;
  end if;

  for r in
    select rf.id, rf.referrer_id, rf.level, rf.amount
      from public.referrals as rf
     where rf.deposit_id = new.id
     order by rf.referrer_id
  loop
    v_saldo := null;

    select w.saldo_disponivel into v_saldo
      from public.wallets as w
     where w.user_id = r.referrer_id
     for update;

    if v_saldo is not null then
      v_deb := least(v_saldo, r.amount);

      if v_deb > 0 then
        update public.wallets
           set saldo_disponivel = saldo_disponivel - v_deb,
               updated_at = pg_catalog.now()
         where user_id = r.referrer_id
        returning saldo_disponivel into v_saldo;

        insert into public.transactions
          (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
        values
          (r.referrer_id, ('referral_n' || r.level)::public.tx_type, -v_deb, v_saldo,
           'saldo_disponivel', 'referrals', r.id, 'estorno comissao nivel ' || r.level);
      end if;
    end if;

    delete from public.referrals where id = r.id;
  end loop;

  return null;
end;
$function$;

CREATE OR REPLACE FUNCTION public.deposits_transicao()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_saldo bigint;
  v_bps bigint;
  v_dias bigint;
  v_bonus bigint;
  v_has_bonus boolean;
begin
  if new.user_id is distinct from old.user_id
     or new.amount is distinct from old.amount
     or new.method is distinct from old.method then
    raise exception 'deposito: user_id, amount e method sao imutaveis'
      using errcode = 'check_violation';
  end if;

  if new.status is not distinct from old.status then
    return new;
  end if;

  if auth.uid() is not null then
    raise exception 'status do deposito so muda pelo backend'
      using errcode = 'check_violation';
  end if;

  if not (
       (old.status = 'pending' and new.status in ('confirmed','failed'))
    or (old.status = 'confirmed' and new.status = 'refunded')
  ) then
    raise exception 'transicao invalida: % -> %', old.status, new.status
      using errcode = 'check_violation';
  end if;

  if new.status = 'failed' then
    new.confirmed_at := null;
    return new;
  end if;

  if new.status = 'confirmed' then
    new.confirmed_at := pg_catalog.now();

    update public.wallets
       set saldo_disponivel = saldo_disponivel + old.amount,
           updated_at = pg_catalog.now()
     where user_id = old.user_id
    returning saldo_disponivel into v_saldo;

    if not found then
      raise exception 'carteira ausente para o usuario' using errcode = 'check_violation';
    end if;

    insert into public.transactions
      (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
    values
      (old.user_id, 'deposit', old.amount, v_saldo, 'saldo_disponivel', 'deposits', old.id, 'deposito confirmado');

    -- bonus so no primeiro deposito confirmado
    if not exists (
         select 1 from public.deposits as d
          where d.user_id = old.user_id and d.status = 'confirmed' and d.id <> old.id
       )
       and not exists (
         select 1 from public.bonuses as b where b.user_id = old.user_id
       )
    then
      select s.value into v_bps from public.settings as s where s.key = 'bonus_first_deposit_bps';
      select s.value into v_dias from public.settings as s where s.key = 'bonus_lock_days';

      if v_bps is null or v_dias is null then
        raise exception 'settings de bonus ausentes' using errcode = 'check_violation';
      end if;

      v_bonus := (old.amount * v_bps + 5000) / 10000;

      update public.wallets
         set saldo_travado = saldo_travado + v_bonus,
             updated_at = pg_catalog.now()
       where user_id = old.user_id
      returning saldo_travado into v_saldo;

      insert into public.transactions
        (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
      values
        (old.user_id, 'bonus', v_bonus, v_saldo, 'saldo_travado', 'deposits', old.id, 'bonus primeiro deposito travado');

      insert into public.bonuses (user_id, amount, locked_until, deposit_id)
      values (old.user_id, v_bonus, pg_catalog.now() + pg_catalog.make_interval(days => v_dias::int), old.id);
    end if;

    return new;
  end if;

  -- Trava o bonus antes da carteira, na mesma ordem do worker de liberacao.
  select b.amount into v_bonus
    from public.bonuses as b
   where b.deposit_id = old.id and not b.unlocked
   for update;
  v_has_bonus := found;

  -- refunded
  update public.wallets
     set saldo_disponivel = saldo_disponivel - old.amount,
         updated_at = pg_catalog.now()
   where user_id = old.user_id
  returning saldo_disponivel into v_saldo;

  if not found then
    raise exception 'carteira ausente para o usuario' using errcode = 'check_violation';
  end if;

  insert into public.transactions
    (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
  values
    (old.user_id, 'withdraw_refund', old.amount, v_saldo, 'saldo_disponivel', 'deposits', old.id, 'deposito estornado');

  -- estorna o bonus vinculado, se ainda nao liberado
  if v_has_bonus then
    update public.wallets
       set saldo_travado = saldo_travado - v_bonus,
           updated_at = pg_catalog.now()
     where user_id = old.user_id
    returning saldo_travado into v_saldo;

    insert into public.transactions
      (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
    values
      (old.user_id, 'bonus_unlock', v_bonus, v_saldo, 'saldo_travado', 'deposits', old.id, 'bonus estornado por refund');

    delete from public.bonuses where deposit_id = old.id and not unlocked;
  end if;

  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.handle_new_cryptal_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_referrer_id uuid;
  v_ref_code    text;
  v_ref_input   text;
  v_constraint_name text;
  v_tentativas  int := 0;
begin
  v_ref_input := pg_catalog.upper(
    pg_catalog.btrim(
      coalesce(new.raw_user_meta_data ->> 'codigo_indicacao', '')
    )
  );

  if v_ref_input <> '' then
    select u.id
      into v_referrer_id
      from public.users as u
     where u.ref_code = v_ref_input
     limit 1;
  end if;

  loop
    v_tentativas := v_tentativas + 1;

    v_ref_code := pg_catalog.upper(
      pg_catalog.substr(
        pg_catalog.replace(pg_catalog.gen_random_uuid()::text, '-', ''),
        1,
        20
      )
    );

    begin
      insert into public.users (id, email, cpf, ref_code, referred_by)
      values (
        new.id,
        new.email,
        nullif(regexp_replace(coalesce(new.raw_user_meta_data ->> 'cpf', ''), '\D', '', 'g'), ''),
        v_ref_code,
        v_referrer_id
      )
      on conflict (id) do update set email = excluded.email;

      exit;
    exception
      when unique_violation then
        get stacked diagnostics v_constraint_name = constraint_name;
        if v_constraint_name = 'users_cpf_key' then
          raise exception 'CPF já cadastrado'
            using errcode = 'unique_violation', constraint = 'users_cpf_key';
        end if;
        if v_constraint_name <> 'users_ref_code_key' then
          raise;
        end if;
        if v_tentativas >= 5 then
          raise;  -- deixa o cadastro falhar alto em vez de gravar perfil errado
        end if;
    end;
  end loop;

  insert into public.wallets (user_id)
  values (new.id)
  on conflict (user_id) do nothing;

  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.liberar_bonus_vencidos()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  r record;
  v_n int := 0;
  v_trav bigint;
  v_disp bigint;
  v_ok boolean;
begin
  for r in
    select b.id, b.user_id, b.amount
      from public.bonuses as b
     where not b.unlocked
       and b.locked_until <= pg_catalog.now()
     order by b.id
     for update skip locked
  loop
    update public.wallets
       set saldo_travado = saldo_travado - r.amount,
           saldo_disponivel = saldo_disponivel + r.amount,
           updated_at = pg_catalog.now()
     where user_id = r.user_id
       and saldo_travado >= r.amount
    returning saldo_travado, saldo_disponivel into v_trav, v_disp;

    v_ok := found;

    update public.bonuses
       set unlocked = true
     where id = r.id;

    if not v_ok then
      continue;
    end if;

    insert into public.transactions
      (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
    values
      (r.user_id, 'bonus_unlock', r.amount, v_trav, 'saldo_travado', 'bonuses', r.id, 'bonus destravado'),
      (r.user_id, 'bonus_unlock', r.amount, v_disp, 'saldo_disponivel', 'bonuses', r.id, 'bonus liberado');

    v_n := v_n + 1;
  end loop;

  return v_n;
end;
$function$;

CREATE OR REPLACE FUNCTION public.reserva_diaria()
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_dia date := (pg_catalog.now() at time zone 'America/Sao_Paulo')::date;
  v_pct bigint;
  v_liab bigint;
  v_res bigint;
begin
  select s.value into v_pct
    from public.settings as s
   where s.key = 'reserve_pct_bps';

  if v_pct is null then
    raise exception 'setting reserve_pct_bps ausente' using errcode = 'check_violation';
  end if;

  select coalesce(sum(w.saldo_disponivel + w.saldo_travado + w.saldo_comissao), 0)
    into v_liab
    from public.wallets as w;

  v_res := (v_liab * v_pct + 5000) / 10000;

  insert into public.reserve (day, liability, reserve_amount)
  values (v_dia, v_liab, v_res)
  on conflict (day) do update
    set liability = excluded.liability,
        reserve_amount = excluded.reserve_amount;

  return v_res;
end;
$function$;

CREATE OR REPLACE FUNCTION public.rls_auto_enable()
 RETURNS event_trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  cmd record;
  tbl name;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        SELECT c.relname INTO tbl FROM pg_catalog.pg_class c WHERE c.oid = cmd.objid;
        EXECUTE format('alter table if exists %I.%I enable row level security', cmd.schema_name, tbl);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$function$;

CREATE OR REPLACE FUNCTION public.users_protege_colunas()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
begin
  if new.id is distinct from old.id then raise exception 'id imutavel'; end if;
  if new.ref_code is distinct from old.ref_code then raise exception 'ref_code imutavel'; end if;
  if new.referred_by is distinct from old.referred_by then raise exception 'referred_by imutavel'; end if;
  new.email := pg_catalog.lower(pg_catalog.btrim(new.email));
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.withdrawals_blindado()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_min bigint;
  v_disp bigint;
  v_trav bigint;
  v_auth_uid uuid;
begin
  select s.value into v_min
    from public.settings as s
   where s.key = 'min_withdraw';

  if v_min is null then
    raise exception 'setting min_withdraw ausente'
      using errcode = 'check_violation';
  end if;

  if new.amount is null or new.amount < v_min then
    raise exception 'saque minimo: % centavos', v_min
      using errcode = 'check_violation';
  end if;

  v_auth_uid := auth.uid();
  new.user_id := coalesce(v_auth_uid, new.user_id);

  if new.user_id is null then
    raise exception 'user_id ausente' using errcode = 'not_null_violation';
  end if;

  if v_auth_uid is not null then
    new.status := 'pending';
    new.paid_at := null;
    new.asaas_transfer_id := null;
  end if;

  new.method := pg_catalog.lower(pg_catalog.btrim(new.method));
  new.destination := pg_catalog.btrim(new.destination);

  if new.method is null or new.method not in ('pix','usdc') then
    raise exception 'metodo invalido' using errcode = 'check_violation';
  end if;

  if new.destination is null or new.destination = '' then
    raise exception 'destino obrigatorio' using errcode = 'check_violation';
  end if;

  update public.wallets
     set saldo_disponivel = saldo_disponivel - new.amount,
         saldo_travado = saldo_travado + new.amount,
         updated_at = pg_catalog.now()
   where user_id = new.user_id
     and saldo_disponivel >= new.amount
  returning saldo_disponivel, saldo_travado into v_disp, v_trav;

  if not found then
    raise exception 'saldo insuficiente' using errcode = 'check_violation';
  end if;

  insert into public.transactions
    (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
  values
    (new.user_id, 'withdraw', new.amount, v_disp, 'saldo_disponivel', 'withdrawals', new.id, 'saque solicitado'),
    (new.user_id, 'withdraw', new.amount, v_trav, 'saldo_travado', 'withdrawals', new.id, 'valor travado');

  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.withdrawals_transicao()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_disp bigint;
  v_trav bigint;
begin
  if new.user_id is distinct from old.user_id
     or new.amount is distinct from old.amount
     or new.method is distinct from old.method
     or new.destination is distinct from old.destination then
    raise exception 'saque: user_id, amount, method e destination sao imutaveis'
      using errcode = 'check_violation';
  end if;

  if new.status is not distinct from old.status then
    return new;
  end if;

  if auth.uid() is not null then
    raise exception 'status do saque so muda pelo backend'
      using errcode = 'check_violation';
  end if;

  if not (
       (old.status = 'pending' and new.status in ('processing','failed'))
    or (old.status = 'processing' and new.status in ('paid','failed'))
    or (old.status = 'paid' and new.status = 'refunded')
  ) then
    raise exception 'transicao invalida: % -> %', old.status, new.status
      using errcode = 'check_violation';
  end if;

  -- processing: nada em carteira
  if new.status = 'processing' then
    new.paid_at := null;
    return new;
  end if;

  -- paid: consome o travado, o dinheiro saiu
  if new.status = 'paid' then
    new.paid_at := pg_catalog.now();

    update public.wallets
       set saldo_travado = saldo_travado - old.amount,
           updated_at = pg_catalog.now()
     where user_id = old.user_id
       and saldo_travado >= old.amount
    returning saldo_travado into v_trav;

    if not found then
      raise exception 'saldo travado insuficiente para liquidar saque'
        using errcode = 'check_violation';
    end if;

    insert into public.transactions
      (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
    values
      (old.user_id, 'withdraw', old.amount, v_trav, 'saldo_travado', 'withdrawals', old.id, 'saque liquidado');

    return new;
  end if;

  -- failed: devolve travado para disponivel
  if new.status = 'failed' then
    new.paid_at := null;

    update public.wallets
       set saldo_travado = saldo_travado - old.amount,
           saldo_disponivel = saldo_disponivel + old.amount,
           updated_at = pg_catalog.now()
     where user_id = old.user_id
       and saldo_travado >= old.amount
    returning saldo_travado, saldo_disponivel into v_trav, v_disp;

    if not found then
      raise exception 'saldo travado insuficiente para estornar saque'
        using errcode = 'check_violation';
    end if;

    insert into public.transactions
      (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
    values
      (old.user_id, 'withdraw_refund', old.amount, v_trav, 'saldo_travado', 'withdrawals', old.id, 'saque falhou, destravado'),
      (old.user_id, 'withdraw_refund', old.amount, v_disp, 'saldo_disponivel', 'withdrawals', old.id, 'saque falhou, devolvido');

    return new;
  end if;

  -- refunded (so a partir de paid): dinheiro ja saiu, volta para disponivel
  update public.wallets
     set saldo_disponivel = saldo_disponivel + old.amount,
         updated_at = pg_catalog.now()
   where user_id = old.user_id
  returning saldo_disponivel into v_disp;

  if not found then
    raise exception 'carteira ausente para o usuario' using errcode = 'check_violation';
  end if;

  insert into public.transactions
    (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
  values
    (old.user_id, 'withdraw_refund', old.amount, v_disp, 'saldo_disponivel', 'withdrawals', old.id, 'saque pago estornado');

  return new;
end;
$function$;

CREATE TRIGGER deposits_referral AFTER UPDATE ON public.deposits FOR EACH ROW EXECUTE FUNCTION deposits_referral();
CREATE TRIGGER deposits_referral_estorno AFTER UPDATE ON public.deposits FOR EACH ROW EXECUTE FUNCTION deposits_referral_estorno();
CREATE TRIGGER deposits_transicao BEFORE UPDATE ON public.deposits FOR EACH ROW EXECUTE FUNCTION deposits_transicao();
CREATE TRIGGER deposits_blindado BEFORE INSERT ON public.deposits FOR EACH ROW EXECUTE FUNCTION deposits_blindado();
CREATE TRIGGER users_protege BEFORE UPDATE ON public.users FOR EACH ROW EXECUTE FUNCTION users_protege_colunas();
CREATE TRIGGER withdrawals_blindado BEFORE INSERT ON public.withdrawals FOR EACH ROW EXECUTE FUNCTION withdrawals_blindado();
CREATE TRIGGER withdrawals_transicao BEFORE UPDATE ON public.withdrawals FOR EACH ROW EXECUTE FUNCTION withdrawals_transicao();

alter table schema_migrations enable row level security;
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
create policy "accrual_self_select" on accrual_log for SELECT to authenticated using ((auth.uid() = user_id));
create policy "bonuses_self_select" on bonuses for SELECT to authenticated using ((auth.uid() = user_id));
create policy "deposits_self_insert" on deposits for INSERT to authenticated with check ((user_id = auth.uid()));
create policy "deposits_self_select" on deposits for SELECT to authenticated using ((auth.uid() = user_id));
create policy "deposits_self_update" on deposits for UPDATE to authenticated using ((user_id = auth.uid())) with check ((user_id = auth.uid()));
create policy "referrals_self_select" on referrals for SELECT to authenticated using ((auth.uid() = referrer_id));
create policy "reserve_service_role_all" on reserve for ALL to service_role using (true) with check (true);
create policy "settings_read" on settings for SELECT to anon, authenticated using (true);
create policy "tx_self_select" on transactions for SELECT to authenticated using ((auth.uid() = user_id));
create policy "users_self_select" on users for SELECT to authenticated using ((auth.uid() = id));
create policy "users_self_update" on users for UPDATE to authenticated using ((auth.uid() = id)) with check ((auth.uid() = id));
create policy "wallets_self_select" on wallets for SELECT to authenticated using ((auth.uid() = user_id));
create policy "withdrawals_self_insert" on withdrawals for INSERT to authenticated with check (((user_id = auth.uid()) AND (amount > 0)));
create policy "withdrawals_self_select" on withdrawals for SELECT to authenticated using ((auth.uid() = user_id));
create policy "withdrawals_self_update" on withdrawals for UPDATE to authenticated using ((user_id = auth.uid())) with check ((user_id = auth.uid()));
commit;

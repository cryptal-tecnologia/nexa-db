-- 039: estrutura da comissao travada, teto mensal e bloqueio de autoindicacao

insert into public.settings (key, value) values
  ('referral_monthly_cap', 500000),
  ('referral_vest_days', 30),
  ('referral_estorno_days', 7)
on conflict (key) do update set value = excluded.value, updated_at = pg_catalog.now();

alter table public.referrals
  add column if not exists release_at timestamptz not null default (pg_catalog.now() + interval '30 days'),
  add column if not exists released boolean not null default false;

-- comissoes antigas ja foram creditadas em saldo_disponivel: marca como liberadas
update public.referrals set released = true where not released;

create index if not exists referrals_release_idx
  on public.referrals (release_at) where not released;

create index if not exists referrals_mes_idx
  on public.referrals (referrer_id, created_at);

-- divida passa a ter origem: deposito ou comissao
alter table public.wallet_debt
  add column if not exists origem text not null default 'deposito';

alter table public.wallet_debt
  drop constraint if exists wallet_debt_origem_check;

alter table public.wallet_debt
  add constraint wallet_debt_origem_check check (origem in ('deposito','comissao'));

drop index if exists public.wallet_debt_deposito_aberto_uidx;

create unique index if not exists wallet_debt_origem_aberta_uidx
  on public.wallet_debt (deposit_id, origem) where settled_at is null;

create or replace function public.handle_new_cryptal_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_referrer_id uuid;
  v_ref_code    text;
  v_ref_input   text;
  v_constraint_name text;
  v_tentativas  int := 0;
  v_cpf         text;
begin
  v_cpf := nullif(regexp_replace(coalesce(new.raw_user_meta_data ->> 'cpf', ''), '\D', '', 'g'), '');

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

  -- autoindicacao: mesmo CPF ou mesmo e-mail do padrinho nao conta
  if v_referrer_id is not null then
    if exists (
      select 1
        from public.users as u
       where u.id = v_referrer_id
         and (
           (v_cpf is not null and u.cpf = v_cpf)
           or (new.email is not null and pg_catalog.lower(u.email) = pg_catalog.lower(new.email))
         )
    ) then
      v_referrer_id := null;
    end if;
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
      values (new.id, new.email, v_cpf, v_ref_code, v_referrer_id)
      on conflict (id) do update set email = excluded.email;

      exit;
    exception
      when unique_violation then
        get stacked diagnostics v_constraint_name = constraint_name;
        if v_constraint_name = 'users_cpf_key' then
          raise exception 'CPF ja cadastrado'
            using errcode = 'unique_violation', constraint = 'users_cpf_key';
        end if;
        if v_constraint_name <> 'users_ref_code_key' then
          raise;
        end if;
        if v_tentativas >= 5 then
          raise;
        end if;
    end;
  end loop;

  insert into public.wallets (user_id)
  values (new.id)
  on conflict (user_id) do nothing;

  return new;
end;
$$;

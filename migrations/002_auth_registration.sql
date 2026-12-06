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
$$;

drop trigger if exists on_auth_user_created_cryptal on auth.users;
create trigger on_auth_user_created_cryptal
after insert on auth.users
for each row execute function public.handle_new_cryptal_user();

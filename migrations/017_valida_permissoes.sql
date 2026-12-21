do $$
declare r record; col record;
begin
  -- 1. tabelas transacionais: cliente cria, nao transita
  for r in
    select * from (values
      ('deposits','INSERT',true),('deposits','UPDATE',false),('deposits','DELETE',false),
      ('withdrawals','INSERT',true),('withdrawals','UPDATE',false),('withdrawals','DELETE',false),
      ('transactions','UPDATE',false),('wallets','UPDATE',false),('bonuses','UPDATE',false)
    ) as v(t,p,esperado)
  loop
    if has_table_privilege('authenticated', r.t, r.p) is distinct from r.esperado then
      raise exception 'privilegio errado: authenticated % em % (esperado %)', r.p, r.t, r.esperado;
    end if;
  end loop;

  -- 2. users: edicao propria so em colunas de perfil
  for r in
    select * from (values
      ('email',false),('pix_key',true),('cpf',true),
      ('id',false),('ref_code',false),('referred_by',false),('created_at',false),('asaas_customer_id',false)
    ) as v(col,esperado)
  loop
    if has_column_privilege('authenticated','users',r.col,'UPDATE') is distinct from r.esperado then
      raise exception 'update de coluna errado em users.% (esperado %)', r.col, r.esperado;
    end if;
  end loop;

  -- 3. users: policy self correta, insert/delete negados
  if not exists (
    select 1 from pg_policies
     where schemaname='public' and tablename='users' and policyname='users_self_update' and cmd='UPDATE'
       and replace(qual,' ','')='(auth.uid()=id)' and replace(with_check,' ','')='(auth.uid()=id)'
  ) then
    raise exception 'policy users_self_update em falta ou errada';
  end if;
  if has_table_privilege('authenticated','users','INSERT')
     or has_table_privilege('authenticated','users','DELETE') then
    raise exception 'authenticated pode INSERT/DELETE em users';
  end if;

  -- 4. trigger de protecao presente e a normalizar email
  if not exists (
    select 1 from pg_trigger t join pg_class c on c.oid=t.tgrelid join pg_proc p on p.oid=t.tgfoid
     where c.relname='users' and c.relnamespace='public'::regnamespace and p.proname='users_protege_colunas' and not t.tgisinternal
  ) then
    raise exception 'trigger users_protege_colunas em falta';
  end if;
  if not exists (
    select 1 from pg_proc p join pg_namespace nsp on nsp.oid=p.pronamespace
     where nsp.nspname='public' and p.proname='users_protege_colunas'
       and pg_get_functiondef(p.oid) ilike '%lower%' and pg_get_functiondef(p.oid) ilike '%btrim%'
  ) then
    raise exception 'users_protege_colunas nao normaliza email';
  end if;

  -- 5. anon nao escreve em lado nenhum (incluindo por coluna)
  for r in select tablename from pg_tables where schemaname='public' loop
    if has_table_privilege('anon', r.tablename, 'INSERT')
       or has_table_privilege('anon', r.tablename, 'UPDATE')
       or has_table_privilege('anon', r.tablename, 'DELETE') then
      raise exception 'anon escreve em %', r.tablename;
    end if;
  end loop;
  for col in select column_name from information_schema.columns where table_schema='public' and table_name='users' loop
    if has_column_privilege('anon','users',col.column_name,'UPDATE') then
      raise exception 'anon pode UPDATE users.%', col.column_name;
    end if;
  end loop;

  -- 6. nenhuma policy de UPDATE fora de users
  if exists (select 1 from pg_policies where schemaname='public' and cmd='UPDATE' and tablename<>'users') then
    raise exception 'policies de UPDATE indevidas: %',
      (select string_agg(tablename||'.'||policyname,', ') from pg_policies where schemaname='public' and cmd='UPDATE' and tablename<>'users');
  end if;

  -- 7. RLS ligado em todas as tabelas com policy
  for r in select c.relname from pg_class c
    where c.relnamespace='public'::regnamespace and c.relkind='r'
      and exists (select 1 from pg_policies p where p.schemaname='public' and p.tablename=c.relname)
  loop
    if not (select relrowsecurity from pg_class where relname=r.relname and relnamespace='public'::regnamespace) then
      raise exception 'rls desligado em %', r.relname;
    end if;
  end loop;

  raise notice 'permissoes OK';
end $$;


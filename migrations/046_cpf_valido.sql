-- F-11: o CPF so era validado no navegador (web/entrar.html:79,90)
-- chamada direta ao Auth/REST e update de perfil persistiam CPF com checksum errado
-- a funcao reproduz a mesma regra do front: 11 digitos, sem sequencia repetida, modulo 11 nos dois DVs
-- CPF existente nao e corrigido nem revalidado em massa; so vale para novas escritas

create or replace function public.cpf_valido(p text)
returns boolean
language plpgsql
immutable
security definer
set search_path = ''
as $$
declare
  v_soma int := 0;
  v_dv   int;
  i      int;
begin
  if p is null or p !~ '^[0-9]{11}$' then
    return false;
  end if;

  if p ~ '^([0-9])\1{10}$' then
    return false;
  end if;

  for i in 1..9 loop
    v_soma := v_soma + pg_catalog.substr(p, i, 1)::int * (11 - i);
  end loop;
  v_dv := (v_soma * 10) % 11;
  if v_dv = 10 then
    v_dv := 0;
  end if;
  if v_dv <> pg_catalog.substr(p, 10, 1)::int then
    return false;
  end if;

  v_soma := 0;
  for i in 1..10 loop
    v_soma := v_soma + pg_catalog.substr(p, i, 1)::int * (12 - i);
  end loop;
  v_dv := (v_soma * 10) % 11;
  if v_dv = 10 then
    v_dv := 0;
  end if;
  if v_dv <> pg_catalog.substr(p, 11, 1)::int then
    return false;
  end if;

  return true;
end;
$$;

create or replace function public.users_valida_cpf()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.cpf is not null and not public.cpf_valido(new.cpf) then
    raise exception 'CPF invalido' using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

drop trigger if exists users_valida_cpf on public.users;
create trigger users_valida_cpf
before insert or update of cpf on public.users
for each row execute function public.users_valida_cpf();
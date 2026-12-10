-- 019: rate limit por usuario em deposito e saque
insert into public.settings (key, value) values
  ('rate_deposit_seconds', '60'),
  ('rate_deposit_max', '5'),
  ('rate_withdraw_seconds', '60'),
  ('rate_withdraw_max', '3')
on conflict (key) do nothing;

create index if not exists idx_withdrawals_user
  on public.withdrawals using btree (user_id, requested_at desc);

create or replace function public.checa_rate(
  p_user uuid, p_tabela text, p_col text, p_max_key text, p_janela_key text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_max bigint;
  v_janela bigint;
  v_n bigint;
begin
  select s.value::bigint into v_max from public.settings as s where s.key = p_max_key;
  select s.value::bigint into v_janela from public.settings as s where s.key = p_janela_key;

  if v_max is null or v_janela is null or v_max <= 0 then
    return;
  end if;

  execute format(
    'select count(*) from public.%I where user_id = $1 and %I > pg_catalog.now() - pg_catalog.make_interval(secs => $2)',
    p_tabela, p_col
  ) into v_n using p_user, v_janela::double precision;

  if v_n >= v_max then
    raise exception 'rate limit %: max % por %s', p_tabela, v_max, v_janela
      using errcode = 'check_violation';
  end if;
end;
$$;

create or replace function public.deposits_rate()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is not null then
    perform public.checa_rate(new.user_id, 'deposits', 'created_at', 'rate_deposit_max', 'rate_deposit_seconds');
  end if;
  return new;
end;
$$;

create or replace function public.withdrawals_rate()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is not null then
    perform public.checa_rate(new.user_id, 'withdrawals', 'requested_at', 'rate_withdraw_max', 'rate_withdraw_seconds');
  end if;
  return new;
end;
$$;

drop trigger if exists deposits_rate on public.deposits;
create trigger deposits_rate
before insert on public.deposits
for each row execute function public.deposits_rate();

drop trigger if exists withdrawals_rate on public.withdrawals;
create trigger withdrawals_rate
before insert on public.withdrawals
for each row execute function public.withdrawals_rate();

revoke all on function public.checa_rate(uuid,text,text,text,text) from public, anon, authenticated;

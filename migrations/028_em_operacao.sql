create table if not exists public.deposit_holds (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  deposit_id uuid not null unique references public.deposits(id) on delete cascade,
  amount bigint not null check (amount > 0),
  release_at timestamptz not null,
  released boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists idx_holds_user on public.deposit_holds (user_id, released);
alter table public.deposit_holds enable row level security;
drop policy if exists "holds_self_select" on public.deposit_holds;
create policy "holds_self_select" on public.deposit_holds for select to authenticated using (auth.uid() = user_id);
grant select on public.deposit_holds to authenticated;
grant all on public.deposit_holds to service_role;
insert into public.settings (key, value) values ('hold_days', 30) on conflict (key) do nothing;
create or replace function public.deposits_hold()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_dias bigint;
begin
  if new.status = 'confirmed' and old.status is distinct from 'confirmed' then
    select s.value into v_dias from public.settings as s where s.key = 'hold_days';
    insert into public.deposit_holds (user_id, deposit_id, amount, release_at)
    values (new.user_id, new.id, new.amount, pg_catalog.now() + pg_catalog.make_interval(days => coalesce(v_dias, 30)::int))
    on conflict (deposit_id) do nothing;
  end if;
  if new.status = 'refunded' and old.status is distinct from 'refunded' then
    delete from public.deposit_holds where deposit_id = new.id;
  end if;
  return new;
end $$;
drop trigger if exists deposits_hold on public.deposits;
create trigger deposits_hold after update on public.deposits for each row execute function public.deposits_hold();
create or replace function public.liberar_holds()
returns int language plpgsql security definer set search_path = '' as $$
declare v_n int;
begin
  update public.deposit_holds set released = true where not released and release_at <= pg_catalog.now();
  get diagnostics v_n = row_count;
  return v_n;
end $$;
revoke all on function public.liberar_holds() from public, anon, authenticated;
do $$
declare v_jobid bigint;
begin
  for v_jobid in select jobid from cron.job where jobname = 'cryptal-liberar-holds' loop perform cron.unschedule(v_jobid); end loop;
  perform cron.schedule('cryptal-liberar-holds', '10 4 * * *', 'select public.liberar_holds();');
end $$;
create or replace function public.withdrawals_blindado()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_min bigint; v_disp bigint; v_trav bigint; v_auth_uid uuid; v_hold bigint;
begin
  select s.value into v_min from public.settings as s where s.key = 'min_withdraw';
  if v_min is null then raise exception 'setting min_withdraw ausente' using errcode = 'check_violation'; end if;
  if new.amount is null or new.amount < v_min then raise exception 'saque minimo: % centavos', v_min using errcode = 'check_violation'; end if;
  v_auth_uid := auth.uid();
  new.user_id := coalesce(v_auth_uid, new.user_id);
  if new.user_id is null then raise exception 'user_id ausente' using errcode = 'not_null_violation'; end if;
  if v_auth_uid is not null then new.status := 'pending'; new.paid_at := null; new.asaas_transfer_id := null; end if;
  new.method := pg_catalog.lower(pg_catalog.btrim(new.method));
  new.destination := pg_catalog.btrim(new.destination);
  if new.method is null or new.method not in ('pix','usdc') then raise exception 'metodo invalido' using errcode = 'check_violation'; end if;
  if new.destination is null or new.destination = '' then raise exception 'destino obrigatorio' using errcode = 'check_violation'; end if;
  select coalesce(sum(h.amount), 0) into v_hold from public.deposit_holds as h where h.user_id = new.user_id and not h.released;
  update public.wallets
     set saldo_disponivel = saldo_disponivel - new.amount,
         saldo_travado = saldo_travado + new.amount,
         updated_at = pg_catalog.now()
   where user_id = new.user_id
     and saldo_disponivel - v_hold >= new.amount
  returning saldo_disponivel, saldo_travado into v_disp, v_trav;
  if not found then
    if exists (select 1 from public.wallets as w where w.user_id = new.user_id and w.saldo_disponivel >= new.amount) then
      raise exception 'valor em operacao: saque disponivel apos o ciclo' using errcode = 'check_violation';
    end if;
    raise exception 'saldo insuficiente' using errcode = 'check_violation';
  end if;
  insert into public.transactions
    (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
  values
    (new.user_id, 'withdraw', new.amount, v_disp, 'saldo_disponivel', 'withdrawals', new.id, 'saque solicitado'),
    (new.user_id, 'withdraw', new.amount, v_trav, 'saldo_travado', 'withdrawals', new.id, 'valor travado');
  return new;
end $$;

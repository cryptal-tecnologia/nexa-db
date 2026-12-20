-- 042: cobertura de caixa, origem do depósito e fila de saque
-- caixa = aportes pix confirmados menos saques pagos menos aportes pix reembolsados
-- cobertura abaixo de cobertura_min_bps coloca o saque na fila em vez de recusar
-- aportes de origem 'operar' não entram no caixa: o dinheiro já estava na casa

-- 1) origem do depósito: backfill em massa usa o default sem reescrever a tabela
alter table public.deposits add column if not exists origem text not null default 'pix';

comment on column public.deposits.origem is
  'pix = aporte externo; operar = saldo próprio convertido em aporte pela RPC operar_disponivel';

do $do$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.deposits'::regclass
       and conname = 'deposits_origem_check'
  ) then
    alter table public.deposits
      add constraint deposits_origem_check check (origem in ('pix','operar'));
  end if;
end;
$do$;

create index if not exists idx_deposits_origem_status on public.deposits (origem, status);

-- backfill: sem rastro de cobranca externa = renovacao interna
update public.deposits
   set origem = 'operar'
 where asaas_payment_id is null
   and external_reference is null;

-- 2) cobertura de caixa em bps; null quando não há passivo
create or replace function public.cobertura_bps()
returns bigint
language plpgsql
stable
security definer
set search_path = ''
as $function$
declare
  v_caixa bigint;
  v_passivo bigint;
begin
  select (coalesce((select sum(d.amount) from public.deposits as d where d.status = 'confirmed' and d.origem = 'pix'), 0)
        - coalesce((select sum(w.amount) from public.withdrawals as w where w.status = 'paid'), 0)
        - coalesce((select sum(d.amount) from public.deposits as d where d.status = 'refunded' and d.origem = 'pix'), 0))::bigint
    into v_caixa;

  select coalesce(sum(w.saldo_disponivel + w.saldo_travado + w.saldo_comissao), 0)::bigint
    into v_passivo
    from public.wallets as w;

  if v_passivo = 0 then
    return null;
  end if;

  return (v_caixa * 10000 + v_passivo / 2) / v_passivo;
end;
$function$;

comment on function public.cobertura_bps() is
  'caixa livre sobre passivo total de wallets, em bps; null sem passivo';

revoke all on function public.cobertura_bps() from public, anon;
grant execute on function public.cobertura_bps() to authenticated, service_role;

-- 3) fila de saque: promessa de pagamento e posição
alter table public.withdrawals add column if not exists promised_at timestamptz;
alter table public.withdrawals add column if not exists queue_position int;

do $do$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.withdrawals'::regclass
       and conname = 'withdrawals_queue_position_check'
  ) then
    alter table public.withdrawals
      add constraint withdrawals_queue_position_check check (queue_position is null or queue_position > 0);
  end if;
end;
$do$;

create index if not exists idx_withdrawals_fila
  on public.withdrawals (queue_position)
  where status in ('pending','processing') and queue_position is not null;

insert into public.settings (key, value) values
  ('cobertura_min_bps', 3500),
  ('withdraw_queue_hours', 48),
  ('withdraw_immediate_hours', 0)
on conflict (key) do nothing;

-- backfill: pago já tem data real; pedido aberto recebe SLA curto contado da solicitação
update public.withdrawals set promised_at = paid_at where paid_at is not null and promised_at is null;

update public.withdrawals as w
   set promised_at = w.requested_at + pg_catalog.make_interval(
         hours => coalesce((select s.value from public.settings as s where s.key = 'withdraw_sla_hours'), 24)::int)
 where w.promised_at is null
   and w.status in ('pending','processing');

-- 4) operar_disponivel grava origem 'operar' e mantém a marca de sessão cryptal.operando
drop function if exists public.operar_disponivel(bigint);
create or replace function public.operar_disponivel(p_valor bigint default null)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare v_uid uuid; v_disp bigint; v_hold bigint; v_livre bigint; v_min bigint; v_valor bigint; v_d uuid;
begin
  v_uid := auth.uid();
  if v_uid is null then raise exception 'sem sessao' using errcode = 'not_null_violation'; end if;
  select coalesce(sum(h.amount),0) into v_hold from public.deposit_holds as h where h.user_id = v_uid and not h.released;
  select w.saldo_disponivel into v_disp from public.wallets as w where w.user_id = v_uid;
  if v_disp is null then raise exception 'carteira ausente'; end if;
  v_livre := v_disp - v_hold;
  select s.value into v_min from public.settings as s where s.key = 'min_deposit';
  v_valor := coalesce(p_valor, v_livre);
  if v_valor < coalesce(v_min, 20000) then raise exception 'minimo para operar: % centavos', coalesce(v_min,20000) using errcode = 'check_violation'; end if;
  if v_valor > v_livre then raise exception 'acima do disponivel: % centavos', v_livre using errcode = 'check_violation'; end if;
  perform pg_catalog.set_config('cryptal.operando', 'on', true);
  insert into public.deposits (user_id, amount, method, origem) values (v_uid, v_valor, 'pix', 'operar') returning id into v_d;
  update public.deposits set status = 'confirmed' where id = v_d;
  update public.wallets
     set saldo_disponivel = saldo_disponivel - v_valor,
         updated_at = pg_catalog.now()
   where user_id = v_uid;
  perform pg_catalog.set_config('cryptal.operando', '', true);
  return v_valor;
end $$;

revoke all on function public.operar_disponivel(bigint) from public, anon;
grant execute on function public.operar_disponivel(bigint) to authenticated, service_role;

-- 5) saque: limite da faixa do maior aporte ativo, SLA por valor, fila por cobertura
-- dentro do limite da faixa é imediato (withdraw_immediate_hours); acima entra na fila
-- cobertura abaixo do mínimo entra na fila com 48h
-- conta com menos de new_account_days fica sempre em 24h e sem fila
create or replace function public.withdrawals_blindado()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_min bigint;
  v_disp bigint;
  v_trav bigint;
  v_auth_uid uuid;
  v_hold bigint;
  v_limite bigint;
  v_horas int;
  v_sla int;
  v_sla_grande int;
  v_teto bigint;
  v_dias_novo int;
  v_sla_novo int;
  v_cobertura bigint;
  v_cob_min bigint;
  v_fila_horas int;
  v_imediato int;
  v_na_fila boolean := false;
  v_pos int;
  v_idade timestamptz;
begin
  select s.value into v_min from public.settings as s where s.key = 'min_withdraw';
  if v_min is null then raise exception 'setting min_withdraw ausente' using errcode = 'check_violation'; end if;
  if new.amount is null or new.amount < v_min then raise exception 'saque minimo: % centavos', v_min using errcode = 'check_violation'; end if;

  v_sla := coalesce((select s.value from public.settings as s where s.key = 'withdraw_sla_hours'), 24)::int;
  v_sla_grande := coalesce((select s.value from public.settings as s where s.key = 'withdraw_sla_big_hours'), 72)::int;
  v_teto := coalesce((select s.value from public.settings as s where s.key = 'withdraw_big_threshold'), 500000);
  v_dias_novo := coalesce((select s.value from public.settings as s where s.key = 'new_account_days'), 7)::int;
  v_sla_novo := coalesce((select s.value from public.settings as s where s.key = 'new_account_sla_hours'), 24)::int;
  v_cob_min := coalesce((select s.value from public.settings as s where s.key = 'cobertura_min_bps'), 3500);
  v_fila_horas := coalesce((select s.value from public.settings as s where s.key = 'withdraw_queue_hours'), 48)::int;
  v_imediato := coalesce((select s.value from public.settings as s where s.key = 'withdraw_immediate_hours'), 0)::int;

  v_auth_uid := auth.uid();
  new.user_id := coalesce(v_auth_uid, new.user_id);
  if new.user_id is null then raise exception 'user_id ausente' using errcode = 'not_null_violation'; end if;
  if v_auth_uid is not null then new.status := 'pending'; new.paid_at := null; new.asaas_transfer_id := null; end if;

  new.method := pg_catalog.lower(pg_catalog.btrim(new.method));
  new.destination := pg_catalog.btrim(new.destination);
  if new.method is null or new.method not in ('pix','usdc') then raise exception 'metodo invalido' using errcode = 'check_violation'; end if;
  if new.destination is null or new.destination = '' then raise exception 'destino obrigatorio' using errcode = 'check_violation'; end if;

  -- limite imediato da faixa do maior aporte ainda em operação
  select t.withdraw_immediate_limit into v_limite
    from public.deposit_holds as h
    join public.deposits as d on d.id = h.deposit_id
    join public.tiers as t on t.id = d.tier_id
   where h.user_id = new.user_id
     and not h.released
   order by h.amount desc
   limit 1;

  -- sem aporte ativo, cai na maior faixa já confirmada do usuário
  if v_limite is null then
    select t.withdraw_immediate_limit into v_limite
      from public.deposits as d
      join public.tiers as t on t.id = d.tier_id
     where d.user_id = new.user_id
       and d.status = 'confirmed'
     order by d.amount desc
     limit 1;
  end if;

  v_limite := coalesce(v_limite, 0);

  select u.created_at into v_idade from public.users as u where u.id = new.user_id;

  if v_idade is null or v_idade > pg_catalog.now() - pg_catalog.make_interval(days => v_dias_novo) then
    v_horas := v_sla_novo;
  else
    if new.amount <= v_limite then
      v_horas := v_imediato;
    else
      v_na_fila := true;
      if new.amount > v_teto then
        v_horas := v_sla_grande;
      else
        v_horas := v_sla;
      end if;
    end if;

    v_cobertura := public.cobertura_bps();
    if coalesce(v_cobertura, 10000) < v_cob_min then
      v_na_fila := true;
      v_horas := greatest(v_fila_horas, v_horas);
    end if;
  end if;

  new.promised_at := pg_catalog.now() + pg_catalog.make_interval(hours => v_horas);

  if v_na_fila then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('cryptal.fila_saque', 0));
    select coalesce(max(w.queue_position), 0) + 1 into v_pos
      from public.withdrawals as w
     where w.queue_position is not null
       and w.status in ('pending','processing');
    new.queue_position := v_pos;
  else
    new.queue_position := null;
  end if;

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
    (new.user_id, 'withdraw', -new.amount, v_disp, 'saldo_disponivel', 'withdrawals', new.id, 'saque solicitado'),
    (new.user_id, 'withdraw', new.amount, v_trav, 'saldo_travado', 'withdrawals', new.id, 'valor travado');

  return new;
end;
$function$;

revoke all on function public.withdrawals_blindado() from public, anon, authenticated;










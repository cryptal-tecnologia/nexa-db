-- 043: fila de saque promovendo por cobertura
-- leitura da cobertura liberada para o usuario somente leitura
-- backfill fecha os depositos confirmados que ficaram sem hold
-- promocao zera a posicao e promete data conforme valor, faixa e settings
-- cobertura_min_bps = 0 desliga o portao de cobertura: promove tudo que esta na fila

-- 1) leitura da cobertura para o papel de consulta
grant execute on function public.cobertura_bps() to supabase_read_only_user;

-- 2) backfill: todo confirmed sem hold recebe o hold com o prazo da faixa
insert into public.deposit_holds (user_id, deposit_id, amount, release_at)
select d.user_id,
       d.id,
       d.amount,
       coalesce(d.confirmed_at, d.created_at, pg_catalog.now())
         + pg_catalog.make_interval(days => coalesce(t.cycle_days,
             (select s.value from public.settings as s where s.key = 'hold_days'), 30)::int)
  from public.deposits as d
  left join public.tiers as t on t.id = d.tier_id
 where d.status = 'confirmed'
   and not exists (
         select 1 from public.deposit_holds as h where h.deposit_id = d.id
       )
on conflict (deposit_id) do nothing;

-- 3) promocao da fila: menor posicao primeiro, para quando a cobertura cai
create or replace function public.processar_fila_saque()
returns int
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_min bigint;
  v_id uuid;
  v_user uuid;
  v_amount bigint;
  v_limite bigint;
  v_horas int;
  v_n int := 0;
begin
  select coalesce((select s.value from public.settings as s where s.key = 'cobertura_min_bps'), 3500)
    into v_min;

  loop
    -- minimo zero desliga o portao; sem passivo a cobertura e null e nao segura a fila
    if v_min > 0 and coalesce(public.cobertura_bps(), 10000) < v_min then
      exit;
    end if;

    select w.id, w.user_id, w.amount
      into v_id, v_user, v_amount
      from public.withdrawals as w
     where w.status in ('pending','processing')
       and w.queue_position is not null
     order by w.queue_position
     limit 1
     for update skip locked;

    if not found then
      exit;
    end if;

    select t.withdraw_immediate_limit into v_limite
      from public.deposit_holds as h
      join public.deposits as d on d.id = h.deposit_id
      join public.tiers as t on t.id = d.tier_id
     where h.user_id = v_user
       and not h.released
     order by h.amount desc
     limit 1;

    if v_limite is null then
      select t.withdraw_immediate_limit into v_limite
        from public.deposits as d
        join public.tiers as t on t.id = d.tier_id
       where d.user_id = v_user
         and d.status = 'confirmed'
       order by d.amount desc
       limit 1;
    end if;

    v_limite := coalesce(v_limite, 0);

    if v_amount <= v_limite then
      v_horas := coalesce((select s.value from public.settings as s where s.key = 'withdraw_immediate_hours'), 0)::int;
    elsif v_amount > coalesce((select s.value from public.settings as s where s.key = 'withdraw_big_threshold'), 500000) then
      v_horas := coalesce((select s.value from public.settings as s where s.key = 'withdraw_sla_big_hours'), 72)::int;
    else
      v_horas := coalesce((select s.value from public.settings as s where s.key = 'withdraw_sla_hours'), 24)::int;
    end if;

    update public.withdrawals
       set queue_position = null,
           promised_at = pg_catalog.now() + pg_catalog.make_interval(hours => v_horas)
     where id = v_id;

    v_n := v_n + 1;

    if v_n >= 1000 then
      exit;
    end if;
  end loop;

  return v_n;
end;
$function$;

comment on function public.processar_fila_saque() is
  'promove a fila de saque enquanto a cobertura estiver no minimo; retorna a quantidade promovida';

revoke all on function public.processar_fila_saque() from public, anon, authenticated;
grant execute on function public.processar_fila_saque() to service_role;

-- 4) saque liquidado, falho ou estornado sai da fila
create or replace function public.withdrawals_fila_limpa()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  update public.withdrawals set queue_position = null where id = new.id and queue_position is not null;
  return null;
end;
$function$;

revoke all on function public.withdrawals_fila_limpa() from public, anon, authenticated;

drop trigger if exists withdrawals_fila_limpa on public.withdrawals;
create trigger withdrawals_fila_limpa
after update on public.withdrawals
for each row
when (new.status is distinct from old.status
      and new.status in ('paid','failed','refunded')
      and new.queue_position is not null)
execute function public.withdrawals_fila_limpa();

-- 5) promocao a cada 10 minutos
do $do$
declare v_jobid bigint;
begin
  for v_jobid in select jobid from cron.job where jobname = 'cryptal-processar-fila-saque' loop
    perform cron.unschedule(v_jobid);
  end loop;

  perform cron.schedule('cryptal-processar-fila-saque', '*/10 * * * *', 'select public.processar_fila_saque();');
end;
$do$;

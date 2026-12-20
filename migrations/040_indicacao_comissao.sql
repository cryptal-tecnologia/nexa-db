-- 040: comissao em saldo_comissao com trava, teto mensal, atividade nos niveis 2/3,
-- estorno so em 7 dias e com divida, liberacao agendada

create or replace function public.deposits_referral()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_referrer uuid;
  v_level int := 0;
  v_bps bigint;
  v_cap bigint;
  v_used bigint;
  v_vest bigint;
  v_amount bigint;
  v_com bigint;
  v_new_id uuid;
begin
  if not (new.status = 'confirmed' and old.status = 'pending') then
    return null;
  end if;

  select s.value into v_vest from public.settings as s where s.key = 'referral_vest_days';

  select u.referred_by into v_referrer
    from public.users as u
   where u.id = new.user_id;

  while v_referrer is not null and v_level < 3 loop
    v_level := v_level + 1;

    -- niveis 2 e 3 exigem operacao ativa do divulgador
    if v_level > 1 then
      if not exists (
        select 1 from public.deposit_holds as h
         where h.user_id = v_referrer and not h.released
      ) then
        select u.referred_by into v_referrer from public.users as u where u.id = v_referrer;
        continue;
      end if;
    end if;

    select s.value into v_bps
      from public.settings as s
     where s.key = 'referral_n' || v_level || '_bps';

    if coalesce(v_bps, 0) > 0 then
      v_amount := (new.amount * v_bps + 5000) / 10000;

      select s.value into v_cap from public.settings as s where s.key = 'referral_monthly_cap';

      if v_cap is not null then
        select coalesce(sum(rf.amount), 0) into v_used
          from public.referrals as rf
         where rf.referrer_id = v_referrer
           and rf.created_at >= pg_catalog.date_trunc('month', pg_catalog.now());

        if v_used >= v_cap then
          v_amount := 0;
        else
          v_amount := least(v_amount, v_cap - v_used);
        end if;
      end if;

      if v_amount >= 1 then
        v_new_id := null;

        insert into public.referrals (referrer_id, referred_id, level, amount, deposit_id, release_at)
        values (v_referrer, new.user_id, v_level, v_amount, new.id,
                pg_catalog.now() + pg_catalog.make_interval(days => coalesce(v_vest, 30)::int))
        on conflict (referrer_id, referred_id, level, deposit_id) do nothing
        returning id into v_new_id;

        if v_new_id is not null then
          update public.wallets
             set saldo_comissao = saldo_comissao + v_amount,
                 updated_at = pg_catalog.now()
           where user_id = v_referrer
          returning saldo_comissao into v_com;

          if v_com is null then
            delete from public.referrals where id = v_new_id;
          else
            insert into public.transactions
              (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
            values
              (v_referrer, ('referral_n' || v_level)::public.tx_type, v_amount, v_com,
               'saldo_comissao', 'referrals', v_new_id, 'comissao nivel ' || v_level || ' travada');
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

revoke all on function public.deposits_referral() from public, anon, authenticated;

drop trigger if exists deposits_referral on public.deposits;
create trigger deposits_referral
after update on public.deposits
for each row execute function public.deposits_referral();

create or replace function public.deposits_referral_estorno()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  r record;
  v_com bigint;
  v_disp bigint;
  v_deb bigint;
  v_rest bigint;
  v_dias bigint;
  v_conf timestamptz;
begin
  if not (new.status = 'refunded' and old.status = 'confirmed') then
    return null;
  end if;

  select s.value into v_dias from public.settings as s where s.key = 'referral_estorno_days';
  v_conf := coalesce(old.confirmed_at, old.created_at);

  -- passado o prazo, a comissao veste e nao volta
  if v_conf + pg_catalog.make_interval(days => coalesce(v_dias, 7)::int) < pg_catalog.now() then
    return null;
  end if;

  for r in
    select rf.id, rf.referrer_id, rf.level, rf.amount, rf.released
      from public.referrals as rf
     where rf.deposit_id = new.id
     order by rf.referrer_id
  loop
    v_com := null;
    v_disp := null;

    select w.saldo_comissao, w.saldo_disponivel into v_com, v_disp
      from public.wallets as w
     where w.user_id = r.referrer_id
     for update;

    if v_com is null then
      continue;
    end if;

    v_rest := r.amount;

    if not r.released and v_com > 0 then
      v_deb := least(v_com, v_rest);
      update public.wallets
         set saldo_comissao = saldo_comissao - v_deb,
             updated_at = pg_catalog.now()
       where user_id = r.referrer_id
      returning saldo_comissao into v_com;

      insert into public.transactions
        (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
      values
        (r.referrer_id, ('referral_n' || r.level)::public.tx_type, -v_deb, v_com,
         'saldo_comissao', 'referrals', r.id, 'estorno comissao nivel ' || r.level);

      v_rest := v_rest - v_deb;
    end if;

    if v_rest > 0 and v_disp > 0 then
      v_deb := least(v_disp, v_rest);
      update public.wallets
         set saldo_disponivel = saldo_disponivel - v_deb,
             updated_at = pg_catalog.now()
       where user_id = r.referrer_id
      returning saldo_disponivel into v_disp;

      insert into public.transactions
        (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
      values
        (r.referrer_id, ('referral_n' || r.level)::public.tx_type, -v_deb, v_disp,
         'saldo_disponivel', 'referrals', r.id, 'estorno comissao nivel ' || r.level || ' liberada');

      v_rest := v_rest - v_deb;
    end if;

    if v_rest > 0 then
      insert into public.wallet_debt (user_id, deposit_id, amount, origem)
      values (r.referrer_id, new.id, v_rest, 'comissao');
    end if;

    delete from public.referrals where id = r.id;
  end loop;

  return null;
end;
$function$;

revoke all on function public.deposits_referral_estorno() from public, anon, authenticated;

drop trigger if exists deposits_referral_estorno on public.deposits;
create trigger deposits_referral_estorno
after update on public.deposits
for each row execute function public.deposits_referral_estorno();

create or replace function public.liberar_comissao()
returns integer
language plpgsql
security definer
set search_path = ''
as $function$
declare
  r record;
  v_n int := 0;
  v_com bigint;
  v_disp bigint;
begin
  for r in
    select rf.id, rf.referrer_id, rf.level, rf.amount
      from public.referrals as rf
     where not rf.released
       and rf.release_at <= pg_catalog.now()
     order by rf.id
     for update skip locked
  loop
    update public.wallets
       set saldo_comissao = saldo_comissao - r.amount,
           saldo_disponivel = saldo_disponivel + r.amount,
           updated_at = pg_catalog.now()
     where user_id = r.referrer_id
       and saldo_comissao >= r.amount
    returning saldo_comissao, saldo_disponivel into v_com, v_disp;

    if not found then
      continue;
    end if;

    update public.referrals set released = true where id = r.id;

    insert into public.transactions
      (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
    values
      (r.referrer_id, ('referral_n' || r.level)::public.tx_type, -r.amount, v_com,
       'saldo_comissao', 'referrals', r.id, 'comissao destravada'),
      (r.referrer_id, ('referral_n' || r.level)::public.tx_type, r.amount, v_disp,
       'saldo_disponivel', 'referrals', r.id, 'comissao liberada');

    v_n := v_n + 1;
  end loop;

  return v_n;
end;
$function$;

revoke all on function public.liberar_comissao() from public, anon, authenticated;
grant execute on function public.liberar_comissao() to service_role;

do $$
declare v_jobid bigint;
begin
  for v_jobid in select jobid from cron.job where jobname = 'cryptal-liberar-comissao' loop
    perform cron.unschedule(v_jobid);
  end loop;
  perform cron.schedule('cryptal-liberar-comissao', '*/15 * * * *', 'select public.liberar_comissao();');
end $$;

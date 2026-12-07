create or replace function public.deposits_referral()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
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
$$;

revoke all on function public.deposits_referral() from public, anon, authenticated;

drop trigger if exists deposits_referral on public.deposits;
create trigger deposits_referral
after update on public.deposits
for each row execute function public.deposits_referral();
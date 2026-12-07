create or replace function public.deposits_referral_estorno()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  r record;
  v_saldo bigint;
  v_deb bigint;
begin
  if not (new.status = 'refunded' and old.status = 'confirmed') then
    return null;
  end if;

  for r in
    select rf.id, rf.referrer_id, rf.level, rf.amount
      from public.referrals as rf
     where rf.deposit_id = new.id
     order by rf.referrer_id
  loop
    v_saldo := null;

    select w.saldo_disponivel into v_saldo
      from public.wallets as w
     where w.user_id = r.referrer_id
     for update;

    if v_saldo is not null then
      v_deb := least(v_saldo, r.amount);

      if v_deb > 0 then
        update public.wallets
           set saldo_disponivel = saldo_disponivel - v_deb,
               updated_at = pg_catalog.now()
         where user_id = r.referrer_id
        returning saldo_disponivel into v_saldo;

        insert into public.transactions
          (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
        values
          (r.referrer_id, ('referral_n' || r.level)::public.tx_type, -v_deb, v_saldo,
           'saldo_disponivel', 'referrals', r.id, 'estorno comissao nivel ' || r.level);
      end if;
    end if;

    delete from public.referrals where id = r.id;
  end loop;

  return null;
end;
$$;

revoke all on function public.deposits_referral_estorno() from public, anon, authenticated;

drop trigger if exists deposits_referral_estorno on public.deposits;
create trigger deposits_referral_estorno
after update on public.deposits
for each row execute function public.deposits_referral_estorno();
drop function if exists public.operar_disponivel();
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
  insert into public.deposits (user_id, amount, method) values (v_uid, v_valor, 'pix') returning id into v_d;
  update public.deposits set status = 'confirmed' where id = v_d;
  return v_valor;
end $$;

revoke all on function public.operar_disponivel(bigint) from public, anon;
grant execute on function public.operar_disponivel(bigint) to authenticated, service_role;

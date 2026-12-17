do $$
declare v_d uuid; v_u uuid;
begin
  select id into v_u from public.users where email='joao123@gmail.com';
  if v_u is not null then
    insert into public.deposits (user_id, amount, method) values (v_u, 901885, 'pix') returning id into v_d;
    update public.deposits set status='confirmed' where id=v_d;
  end if;
  select id into v_u from public.users where email='miguel123242000@gmail.com';
  if v_u is not null then
    insert into public.deposits (user_id, amount, method) values (v_u, 905285, 'pix') returning id into v_d;
    update public.deposits set status='confirmed' where id=v_d;
  end if;
end $$;

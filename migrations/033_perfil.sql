-- 033: dados de perfil (nome e celular)
alter table public.users add column if not exists nome text;
alter table public.users add column if not exists phone text;
grant update (nome, phone) on public.users to authenticated;
drop policy if exists "users_self_update" on public.users;
create policy "users_self_update" on public.users for update to authenticated
  using (auth.uid() = id) with check (auth.uid() = id);

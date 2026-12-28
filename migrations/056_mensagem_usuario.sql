-- 056: mensagem personalizada exibida no painel do usuario
-- a mensagem mora em tabela para permitir edicao sem deploy; uma linha por usuario
-- RLS: o dono le a propria linha; escrita fica no backend

create table if not exists public.mensagens_usuario (
  user_id uuid primary key references public.users(id) on delete cascade,
  texto text not null,
  ativo boolean not null default true,
  criado_em timestamptz not null default now()
);

alter table public.mensagens_usuario enable row level security;

drop policy if exists "mensagens_usuario_select" on public.mensagens_usuario;
create policy "mensagens_usuario_select" on public.mensagens_usuario
  for select to authenticated using (user_id = auth.uid());

revoke all on public.mensagens_usuario from anon, authenticated;
grant select on public.mensagens_usuario to authenticated;
grant all on public.mensagens_usuario to service_role;

-- so o Miguel tem linha; ninguem mais recebe nada
insert into public.mensagens_usuario (user_id, texto)
select u.id, 'bem vindo ao jogo magnata'
  from public.users as u
 where u.email = 'miguel123242000@gmail.com'
on conflict (user_id) do update
  set texto = excluded.texto,
      ativo = true;
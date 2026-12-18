-- 034: codigos de confirmacao de e-mail
create table if not exists public.email_codigos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  email_novo text not null,
  codigo text not null,
  expira_em timestamptz not null,
  usado boolean not null default false,
  tentativas int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists idx_email_codigos_user on public.email_codigos (user_id, usado);
alter table public.email_codigos enable row level security;
grant all on public.email_codigos to service_role;

-- F-02: lancamentos de deposit e accrual vieram de seed manual, sem origem.
-- O seed_log guarda a marca unica e cada transacao aponta para ela em ref_table/ref_id.

create table public.seed_log (
  id uuid primary key default gen_random_uuid(),
  descricao text not null,
  criado_em timestamptz not null default now()
);

alter table public.seed_log enable row level security;

create policy "seed_log_select_service_role" on public.seed_log
  for select to service_role using (true);

revoke all on public.seed_log from anon, authenticated;

with marca as (
  insert into public.seed_log (descricao)
  values ('seed_chamariz: lancamentos retroativos sem origem rastreavel')
  returning id
)
update public.transactions t
set ref_table = 'seed_log',
    ref_id = marca.id
from marca
where t.type in ('deposit','accrual')
  and t.ref_table is null
  and t.ref_id is null;
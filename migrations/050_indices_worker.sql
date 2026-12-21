-- F-14: indices para as consultas do worker.
-- 1) holds vencidos: a liberacao varre deposit_holds por release_at, so os nao liberados importam.
-- 2) accrual_log por usuario: leitura do extrato de rendimento, do mais recente para o mais antigo.

create index if not exists idx_holds_release_at_pendente
  on public.deposit_holds (release_at)
  where not released;

create index if not exists idx_accrual_log_user_created
  on public.accrual_log (user_id, created_at desc);

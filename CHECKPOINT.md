# CHECKPOINT — nexa-db

Atualizado: 2026-12-09
HEAD: cb99b69 (origin/main)
Remote: git@github.com:cryptal-tecnologia/nexa-db.git

## Estado

Modelo de escrita fechado: o cliente autenticado cria deposito e saque; so o backend
(service_role) transita estado. Provado por test-cli, test-016b e test-flow3.
Ledger e carteira consistentes em cada passo (diff zero no test-flow3).

## Invariantes

- deposits/withdrawals: blindado (BEFORE INSERT) forca status=pending, repoe user_id
  para o dono do JWT, limpa confirmed_at/paid_at/tx_hash/asaas_* e normaliza method/destination.
- transicao (BEFORE UPDATE) recusa qualquer mudanca de status quando auth.uid() existe.
- user_id, amount, method (e destination, nos saques) imutaveis no UPDATE.
- Minimos lidos de settings: min_deposit, min_withdraw.
- Saque: debita disponivel -> travado no INSERT; paid consome travado; failed devolve
  a disponivel; refunded (so de paid) repoe a disponivel. processing nao mexe em dinheiro.
- Deposito confirmado abate divida (wallet_debt), com ledger em debt_settle.
- Saldo tem de acompanhar a soma do ledger por column_affected.

## Permissoes (estado atual)

- authenticated: SELECT em tudo; INSERT em deposits, withdrawals.
- anon: revogado em wallet_debt e schema_migrations.
- Policies de UPDATE removidas em deposits e withdrawals (eram decorativas).
- UPDATE/DELETE/INSERT revogados ao cliente em transactions, wallets, bonuses.

## Migracoes

001..007 commitadas ate cb99b69.
008..018 aplicadas em runtime, POR COMMITAR.
099_validate e inventario (imprime, nunca falha).

## FEITO

- Refund blindado e ledger de refund (008, 009).
- debt_settle em transacoes (010).
- Deposito abate divida (011); bonus com divida (012); sinal no ledger (013);
  divida unica (014).
- Cliente cria deposito/saque (015); sem UPDATE ao cliente (016).
- Testes: test-ledger, test-reabre, test-rls, test-cli, test-016, test-016b,
  test-flow2 (divergencia por seed), test-flow3 (limpo), test_liberar_bonus
  (A libera, B travado insuficiente fica travado, C nao vencido intocado).
- 018_liberar_bonus_guard: guarda de saldo em liberar_bonus_vencidos com
  reconciliacao de bonus marcados unlocked sem ledger. Recriada com permissao
  service_role apenas.

## A FALTA

1. 017_valida_permissoes aplicada e a passar.
2. Corrigir test-flow2 ou dar-lhe seed no ledger (tem falso DIVERGE).
3. Confirmar que o frontend web/ usa insert direto e nao update ao status.
4. Limpar testes soltos: consolidar em tests/ ou apagar os val*.js, inv*.js.
5. Commit das 008..016 + checkpoint.

## Riscos abertos

- Deposito/saque podem ser criados por authenticated sem limite de taxa (sem debounce).
- reserva_diaria e cron nao revalidados desde as alteracoes de permissao.
- accrue/accrual_diario e liberar_bonus_vencidos validados; motor fechado.
- Sem rollback de 015/016/018 escrito; desfazer = grant update + recriar policies.

## Restauro

Ver RESTORE.md. Backups com sha256 em backups/<stamp>. schema_migrations guarda
versoes aplicadas. .env, _snap, backups e node_modules fora do git.

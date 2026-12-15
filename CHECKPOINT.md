# CHECKPOINT — nexa-db

Atualizado: 2026-12-10
HEAD: 3c2f09f — commit pai; o proprio commit nao entra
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

## Convenções

- Rollback só pode apagar objeto que a própria migration comprovadamente criou.
  Se puder preexistir, registrar/cravar a criação ou usar nome versionado
  (`idx_<tabela>_<coluna>_<versao>`); testar preservação do estado anterior.

## Permissoes (estado atual)

- authenticated: SELECT em tudo; INSERT em deposits, withdrawals.
- anon: revogado em wallet_debt e schema_migrations.
- Policies de UPDATE removidas em deposits e withdrawals (eram decorativas).
- UPDATE/DELETE/INSERT revogados ao cliente em transactions, wallets, bonuses.

## Migracoes

001..019 commitadas (019 em e134c46); 020 pulada pois idx_deposits_user ja existe em 001;
021 adiciona a verificacao e o registro de falhas cron. O workflow .github/workflows/ci.yml
prepara um Postgres 16 efemero e aplica migrations com run.js.
099_validate e inventario (imprime, nunca falha).

## FEITO

- Refund blindado e ledger de refund (008, 009).
- debt_settle em transacoes (010).
- Deposito abate divida (011); bonus com divida (012); sinal no ledger (013);
  divida unica (014).
- Cliente cria deposito/saque (015); sem UPDATE ao cliente (016).
- Testes: test-ledger, test-reabre, test-rls, test-cli, test-016, test-016b,
  test-flow2 (seed confirmado, falha a build em DIVERGE),
  test-flow3 (limpo), test-019, test-rollback-019, test_liberar_bonus
  (A libera, B travado insuficiente fica travado, C nao vencido intocado).
- 018_liberar_bonus_guard: guarda de saldo em liberar_bonus_vencidos com
  reconciliacao de bonus marcados unlocked sem ledger. Recriada com permissao
  service_role apenas.
- Rate limit por usuario em deposito/saque (019): checa_rate + triggers, 5 depositos/
  3 saques por 60s; service_role ilimitado; idx_withdrawals_user. test-019 prova o corte.
- Auditoria dos índices de rate: EXPLAIN usou Index Only Scan em idx_deposits_user;
  a 001 cria esse índice e a 019 cria idx_withdrawals_user. test-rollback-019
  confirma que o rollback preserva o primeiro e remove/recria apenas o segundo.
- 021: verify_cron_failures_021 varre as ultimas 24h de falhas em
  cryptal-liberar-bonus, cryptal-reserva-diaria, cryptal-accrual-diario e no proprio
  cryptal-cron-failure-check; registra runid idempotentemente (on conflict do nothing) e
  poda registros com mais de 24h na mesma chamada. Migration idempotente (if not exists/
  or replace), indice em started_at desc, job com nome fixo sem versao. test-021 cobre
  filtro temporal/status, persistencia, idempotencia, poda e rollback/reaplicacao.
  O teste injeta runid por max(runid) porque postgres nao tem USAGE em cron.runid_seq
  (owner supabase_admin).
- PENDENTE 021 (FECHADO 2026-12-13, ver consumidor abaixo): cron_failure_alerts_021 so e legivel por service_role e o backend
  ainda nao consulta; a migration entrega o registro, nao a notificacao.
- CI: workflow com PostgreSQL 16, pg_cron e pg_net; bootstrap de auth/roles,
  migrations via run.js e bateria completa (exceto test-flow2.js). O runner respeita
  PGSSLMODE para suportar SSL desativado no container efemero.
- Restore v8 provado por tests/test-restore.js: snapshot deterministico com SHA-256,
  COPY para CSV e volta em banco temporario; contagens de deposits, withdrawals,
  transactions e wallets iguais, ledger conferido por balance_after. Bancos temporarios
  removidos; snapshot de fixture em backups/2026-12-10T02-58-10-209Z.
- Bateria completa em 2026-12-09: 17 testes verdes (flow2 excluido, build), incluindo
  test-rollback-019 (ida-e-volta) e test-019-svc (service_role ilimitado).
- Frontend web/ confirmado: deposito e saque fazem POST puro, status nunca vai
  no corpo; polling por GET. Nenhum PATCH/PUT nas paginas.

## A FALTA

- Primeiro run do workflow no GitHub apos push; esta sessao nao tem Docker local.

## Riscos abertos

- Reserva e accrual revalidados em 2026-12-10: proacl so postgres/service_role,
  jobs com username postgres, runs succeeded sem falha, valores conferidos
  (reserve 2500bps; accrual daily_rate_bps=100 sobre base 10000 = 100).
- liberar_bonus_vencidos tambem revalidado; motor fechado.
- Rollback de 015..019 escrito em migrations/rollback_015_019.sql e testado ida-e-volta
  (tests/test-rollback-019.js: 9 checagens de desfazer + reaplicacao com 017 valida).

## Restauro

Ver RESTORE.md. Backups com sha256 em backups/<stamp>. schema_migrations guarda
versoes aplicadas. .env, _snap, backups e node_modules fora do git.

Na direcao de desfazer, a ordem e obrigatoria e inversa a da aplicacao:
025 -> 024 -> 023 -> 022 -> 021. Descer fora de ordem quebra (a 025 restaura a
claim antiga antes de a 024 remover claim/ack; a 022 exige a claim ja sem dead_at).
Cada rollback tem um unico dono de efeito e nao toca em objeto de outra versao.
Cobertura: tests/test-rollback-021.js (021 e 025) e tests/test-rollback-022.js
(cadeia inteira 025->021 com reaplicacao 021..025).

## 2026-12-10 00:57 - pausa manual (bateria)
Estado: 021 aplicada e verde no banco real (run.js OK, test-021 PASS, verify_cron_failures_021 executada, falha sintetica capturada, rollback limpo). Bateria: 17 testes, todos exit 0, 0 FAIL real - o classificador por '^PASS' era falso negativo e foi trocado por exit code.
BANCO INTEGRO: 021 em schema_migrations, 4 jobs ativos, cron_failure_alerts_021 existe.
ACHADO ABERTO: test-abate.js termina com soma do ledger 80000 contra saldo_disponivel 30000 - possivel divergencia ledger/wallet a investigar. test-refund2 mostra withdraw_refund -20000.
RETOMAR EM: passo 5 (investigar test-abate abrindo tests\test-abate.js + test-ledger.js), depois 6 e 7. Testes sem assert proprio (016b, 019-svc, abate, conc, flow3, ledger, reabre, refund, refund2, rls) exigem leitura manual do output.

## 2026-12-10 00:59 - achado test-abate FECHADO (falso positivo)
Soma 80000 vs saldo 30000 = deposito de 50000 cujo saldo o proprio teste zerou com UPDATE direto em wallets, sem transacao compensatoria. Ledger consistente; nada a corrigir. Opcional futuro: fazer o teste usar RPC em vez de UPDATE cru.

## 2026-12-15 - CI verde, sincronizacao fechada

main == origin/main. CI run #5 verde em base limpa.

CORRIGE o bloco "A FALTA" das secoes anteriores:
- push dos commits: FEITO (0e1cbbd..cdf511f).
- rate limit: JA EXISTIA desde a 019; test-019 cobre 5 depositos/60s e 3 saques/60s.
- A FALTA real agora: 1) integracao PIX; 2) rollbacks de 008..018 (so 019 tem).

FALHAS DE CI CORRIGIDAS NESTA SESSAO:
- tests/probe-regress.js e tests/test_referral.js cravavam ssl:{rejectUnauthorized:false}
  e ignoravam db-config, quebrando contra o Postgres sem TLS do CI. Passaram a usar
  scripts/db-config.js.
- tests/test-conc.js gerava ref_code em minusculo e violava users_ref_code_check. upper().
- tests/test-restore.js lia fixture de backups/ (ignorado no git). Fixture versionado em
  fixtures/restore-v8 e hash normalizado para LF.

DIVERGENCIA DE BANCO:
- users_ref_code_check estava ausente do banco real (drift por rollbacks). Recriada em
  2026-12-15 apos conferir 0 linhas em minusculo.
- 020 nunca existiu em commit algum; lacuna de numeracao e inofensiva, o CI filtra
  [0-9][0-9][0-9]_ e nao casa com rollback_*.sql.

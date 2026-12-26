# Estado atual e pendências do CRYPTAL

## Cabeçalho

- Data do levantamento: 26/12/2026 (America/Sao_Paulo)
- Commit HEAD: c632dcd56b9a0d3e0a59b09935285dd27ab21e91
- Branch: main (tracking origin/main)
- HEAD == origin/main: sim, c632dcd nos dois lados
- Último commit: "fix: evita cobranca e transferencia duplicadas em retentativa (F-06)", 22/12/2026 00:26:14 -0300
- Projeto Supabase: cryptal-prod (hmxytbtreyhqlwcugfsg), consultas somente leitura
- Este documento é diagnóstico. Nenhum código, migration ou dado do banco foi alterado.

## Repositório

- Branch main limpa em relação ao remoto: `git status --short` traz apenas dois arquivos não rastreados, `ordem-estado.txt` e `ordem-f06.txt`.
- `git branch -vv`: `main c632dcd [origin/main]`. Sem branch local à frente ou atrás.
- HEAD idêntico a origin/main, sem commits pendentes de push e sem divergência de histórico.
- Remoto: `git@github.com:cryptal-tecnologia/nexa-db.git`.
- Estrutura presente: 27 arquivos em `tests/`, 16 páginas em `web/`, 4 funções em `supabase/functions/` (asaas-webhook, email-codigo, pix-cobranca, saque-pagamento), 62 arquivos em `migrations/`.
- `package.json` sem script de teste (o campo `test` aponta para um echo que retorna exit 1). A bateria é executada arquivo a arquivo com `node`.

## Migrações

- Arquivos em `migrations/`: 62 no total, sendo 54 no padrão `NNN_nome.sql` (001 a 054 com lacuna na 020) e 8 scripts `rollback_*.sql`.
- Linhas em `supabase_migrations.schema_migrations`: 54.
- Versões no repositório que não existem no remoto: nenhuma.
- Versões no remoto que não existem no repositório: nenhuma.
- A lacuna da versão 020 existe nos dois lados, então não é divergência.
- Última versão aplicada no remoto: 054 (webhook_registrar_fix). A 099 (validate) também consta na coluna Remote.
- Ledger sem contaminação por SQL avulso: nesta rodada não há `fix_rendimento`, `rollback_027` nem `t` na `schema_migrations`, diferente do que o relatório estático de 19/12 descrevia.
- Migrações e banco alinhados. Nenhuma migration pendente de aplicação e nenhuma aplicada só no remoto.

## Achados

Relatório `qa/RELATORIO_ESTATICO.md` lido inteiro (580 linhas). O próprio arquivo já traz a seção "Resolução aplicada — 20/12/2026", que reclassifica os 19 achados. Agrupamento pelo status mais recente registrado no arquivo:

### Fechado (18)

- F-01 (trading ao vivo) — migração —, números do site marcados como referência e legenda de que o painel é ilustrativo.
- F-02 (lançamentos sem origem) — 049, seed_log vincula as 40 transações de seed.
- F-03 (RPC contra trigger) — 037, marca de sessão cryptal.operando libera a transição.
- F-04 (e-mail contorna código) — 048, update de email revogado de authenticated.
- F-05 (OTP previsível) — código, crypto.getRandomValues, bloqueio em 5 tentativas e CORS restrito.
- F-06 (fluxo PIX e liquidação) — 053, 054, funções versionadas e test-asaas cobrindo idempotência.
- F-07 (scripts mexem em conta) — cabeçalho de script manual nas seed.
- F-08 (escrita de anon/authenticated em holds e afins) — 044, 045, 052.
- F-09 (migrations fora do padrão) — 001 a 049 na coluna Remote e run.js restritivo.
- F-10 (innerHTML no perfil) — troca por textContent.
- F-11 (CPF só no navegador) — 046, validação no banco.
- F-12 (parseFloat em centavos) — conversão por dígitos inteiros.
- F-13 (taxa e ciclo por faixa) — 041, 047, texto público alinhado.
- F-14 (índices de worker) — 050.
- F-16 (reserva x caixa medido) — 051, cobertura_bps separada da meta contábil.
- F-17 (TLS desligado no driver) — scripts/db-config.js valida a CA.
- F-18 (label sem for e overflow) — labels associadas e breakpoint de 800px.
- F-19 (encerramento de sessão) — centralizado em encerrarSessao.

### Fechado com residual (1)

- F-15 (cobertura dos testes) — fechado no escopo pedido, mas o próprio texto registra que `test-019-svc.js` e `test-restore.js` seguem sem ajuste.

### Pendente (0)

Nenhum item marcado como pendente no relatório.

### Aberto (0)

Nenhum item marcado como aberto no relatório.

### Itens não fechados

- F-15, residual: `test-019-svc.js` e `test-restore.js` continuam sem tratamento equivalente ao aplicado nos demais.

### Efeito colateral ainda vigente

- 3 contas de teste em produção (teste-padrinho, teste-afilhado, teste-neto em cryptal.local) com depósitos, holds e comissões associados. Hoje há 28 carteiras e 25 usuários com e-mail de teste, `@cryptal.local` ou `@exemplo.pt`.

## Functions

- Implantadas no projeto (`supabase functions list`): apenas `email-codigo`, status ACTIVE, versão 3.
- Só no repositório, sem deploy: `pix-cobranca`, `asaas-webhook`, `saque-pagamento`.
- Consequência direta: depósito PIX, conciliação por webhook e pagamento de saque não rodam em produção. A tela de depósito chama `pix-cobranca`, que não está implantada.

## Números

Coletados por consulta somente leitura em 26/12/2026.

- deposits total: 63. Confirmados: 13. Pendentes: 3. Estornados: 47.
- deposits com asaas_payment_id: 0 de 63.
- deposits com origem `pix`: 18 (16 estornados, 2 pendentes). Com origem `operar`: 47 (13 confirmados, 1 pendente, 33 estornados).
- deposits confirmados com origem `pix`: 0. Ou seja, nenhum depósito PIX confirmado entrou por gateway até hoje; todas as confirmações vieram do caminho `operar`.
- withdrawals total: 25, todas com status `paid`. Sem paid_at: 0.
- withdrawals `paid` sem asaas_transfer_id: 25 de 25. Nenhum saque pago passou por transferencia automatica; todos foram marcados por outro caminho.
- wallet_debt com settled_at nulo: 23. Soma de wallet_debt: 2.350.000 centavos (R$ 23.500,00).
- Holds não liberados: 14.
- Wallets: 28, sendo 5 com saldo. Saldo disponível somado 6.037.892, travado 7.500, comissão 0.
- Passivo total (disponível + travado + comissão): 6.045.392.
- Caixa medido por cobertura_bps: pix confirmado 0 menos saques pagos 1.250.000 menos estornos pix 800.000 = -2.050.000.
- public.cobertura_bps(): -3390 (caixa negativo, passivo 6.045.392).
- Meta mínima de cobertura `cobertura_min_bps`: 3500. Resultado está 6890 bps abaixo da meta.
- reserve: 20 linhas, 16.062.917 em reserve_amount. tax_reserve: 21 linhas, 163.630.
- accrual_log: 643 linhas.

## Settings

Valores vigentes em `public.settings`:

- referral_n1_bps: 1000 (10%)
- referral_n2_bps: 300 (3%)
- referral_n3_bps: 200 (2%)
- referral_monthly_cap: 500000 (R$ 5.000,00)
- referral_vest_days: 30
- referral_estorno_days: 7
- bonus_first_deposit_bps: 500 (5%)
- asaas_pix_expira_min: 30
- daily_rate_bps: 100
- reserve_pct_bps: 3500
- cobertura_min_bps: 3500
- min_deposit: 20000 / min_withdraw: 5000
- withdraw_sla_hours: 24 / withdraw_sla_big_hours: 72 / withdraw_big_threshold: 500000
- withdraw_queue_hours: 48 / withdraw_immediate_hours: 0
- tax_reserve_bps: 600

## Segredos

`supabase secrets list` só devolve nomes. Já configurados: RESEND_API_KEY, RESEND_FROM, SUPABASE_ANON_KEY, SUPABASE_DB_URL, SUPABASE_JWKS, SUPABASE_PUBLISHABLE_KEYS, SUPABASE_SECRET_KEYS, SUPABASE_SERVICE_ROLE_KEY, SUPABASE_URL.

Chaves pedidas e ausentes:

- ASAAS_API_KEY: ausente
- ASAAS_WEBHOOK_TOKEN: ausente
- WORKER_TOKEN: ausente
- ASAAS_BASE_URL: ausente

As quatro chaves do Asaas/worker não existem no projeto. Mesmo com deploy das funções, elas não funcionariam sem esses segredos.

## Divergências de texto

Conferência de `web/index.html` e `web/termos.html` contra settings e `public.tiers`.

- Taxa × faixa. tiers tem 80, 90, 100 e 110 bps para aportes de 20.000 a 99.999, de 100.000 a 499.999, de 500.000 a 1.999.999 e acima de 2.000.000. O texto em index.html:145, index.html:201 e termos.html:39 diz "0,80% a 1,10% ao dia conforme o valor aportado". Faixa e percentuais batem.
- Ciclo. tiers tem 30, 45, 60 e 90 dias. O texto diz "30 a 90 dias" em index.html:245, index.html:258 e termos.html:39. Bate na borda, sem citar as faixas intermediárias.
- Percentual de indicação. Settings em 10% / 3% / 2%. index.html:251 e termos.html:43 falam em "três níveis" sem número. `web/indicacao.html` não fixa percentual no texto: a tela carrega os valores via RPC e só mostra o total por nível. Não há número de indicação errado no texto, mas também não há percentual publicado.
- Vest de indicação. Texto em 30 dias, setting referral_vest_days 30. Bate.
- Estorno de indicação. Texto em "regras de estorno" sem prazo, setting referral_estorno_days 7. Omisso, não divergente.
- Depósito mínimo. Texto "a partir de R$ 200" (index.html:177), min_deposit 20000. Bate.
- Saque mínimo. Texto "R$ 50" (index.html:148, index.html:243), min_withdraw 5000. Bate.
- Prazo de saque. termos.html:41 diz "imediato até o limite, 24h até R$ 5.000 e 72h acima". O banco tem withdraw_immediate_hours 0 (imediato desligado), faixa de 24h até 500.000 centavos e 72h acima. Do texto para o banco há uma divergência de conceito: o texto promete parcela imediata que hoje está zerada, e a RPC de saque só existe com o worker de pagamento não implantado.
- Cadastro sem documento. index.html:176 diz "sem documento", mas o cadastro exige CPF com validação de dígitos (entrar.html:52-55, 046 no banco). Divergente.
- Saque em até 24h. index.html:9 e index.html:241 prometem 24h. O setting existe, mas o pagamento depende de function não implantada e secret ausente. Promessa não sustentada pelo runtime atual.
- Crédito do rendimento. index.html:242 diz "de hora em hora", compatível com o cron horário, mas index.html:178 e termos.html:39 falam em "todo dia" e "ciclo diário". Há dois discursos de cadência na mesma comunicação.
- "Operação 24h" e "latência 38 ms", "uptime 99,98%", "assertividade 71%", "drawdown 0,4%": valores fixos no HTML, sem fonte de dados no repositório. Continuam como referência declarada.
- Reserva e cobertura. termos.html:45 diz reserva interna de 35% e bloqueio de saque abaixo da meta. Settings reserve_pct_bps e cobertura_min_bps em 3500. Texto e settings batem; o problema é que a cobertura real é -33,9%, abaixo da meta.

## Pendências

Ordenadas por risco. B = bloqueio operacional, M = melhoria.

### Alto

1. [B] Funções `pix-cobranca`, `asaas-webhook` e `saque-pagamento` não implantadas. Sem elas não há depósito PIX, confirmação por webhook nem pagamento de saque em produção. Falta: deploy das três funções. Depende de credencial e ambiente com Docker, que o próprio relatório aponta como ausente na máquina.
2. [B] Quatro segredos ausentes: ASAAS_API_KEY, ASAAS_WEBHOOK_TOKEN, WORKER_TOKEN, ASAAS_BASE_URL. Sem eles, mesmo com deploy, as funções quebram. Para saque ainda dependem de SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY, que existem. Falta: criar as chaves no painel Asaas e gravar via `supabase secrets set`. Depende de conta Asaas e de terceiro (Asaas) para gerar as chaves.
3. [B] Webhook do Asaas não cadastrado. A função asaas-webhook valida o header asaas-access-token, mas não há prova de cadastro do endpoint no painel Asaas. Falta: cadastrar a URL da function e o token no Asaas. Depende de conta Asaas e de deploy prévio da função.
4. [B] Cobertura de caixa negativa: cobertura_bps -3390 contra meta de 3500. Caixa medido -2.050.000 e passivo 6.045.392. Falta: aporte de caixa externo ou revisão da política de saque. Depende de decisão de tesouraria, não de código.
5. [B] Zero depósitos PIX confirmados no histórico. Todos os 13 confirmados vieram do caminho `operar` (RPC que cria depósito sintético). O fluxo PIX real nunca fechou uma confirmação em produção. Falta: o mesmo conjunto do item 1 mais teste com valor real em sandbox Asaas. Depende de credencial e de terceiro.
6. [B] Todo o pagamento de saque é manual hoje: 25 saques `paid`, nenhum com transferência automática; a fila `cryptal-processar-fila-saque` roda a cada 10 minutos mas a function que transfere não está implantada. Falta: function implantada e credencial de transferência. Depende de terceiro (Asaas).
7. [Médio→Alto, M] Ledger com massa de teste em produção: 47 depósitos de origem `operar`, 33 deles estornados, 643 accruals e 28 carteiras, 25 usuários com e-mail de teste. Confunde a leitura operacional e a cobertura. Falta: decisão sobre limpeza ou marcação. Depende de decisão de produto.

### Médio

8. [M] Dívida aberta de 2.350.000 centavos em 23 registros de wallet_debt sem settled_at. Comissão acumulada hoje é 0, então a dívida não vem de comissão estornada; precisa de origem confirmada. Falta: conferir origem das dívidas (`origem` por registro). Depende de análise de dados.
9. [M] `test-019-svc.js` e `test-restore.js` sem ajuste, residual aberto de F-15. Falta: padronizar asserts e transação nesses dois. Depende só do repositório.
10. [M] `package.json` sem script de teste; a bateria só roda manualmente arquivo a arquivo. Falta: alvo único de execução. Depende só do repositório.
11. [M] Texto de saque promete parcela "imediata" com withdraw_immediate_hours 0. Falta: alinhar texto ou ligar o imediato. Depende de decisão de produto.
12. [M] Texto de cadastro "sem documento" contra CPF obrigatório. Falta: corrigir o texto. Depende só do repositório.
13. [M] Cadência de rendimento com dois discursos ("de hora em hora" e "todo dia"). Falta: unificar. Depende só do repositório.
14. [M] Sem percentual de indicação publicado, embora os níveis existam no banco e na tela. Falta: decidir se publica 10/3/2. Depende de decisão de produto.
15. [M] Números de performance (71% assertividade, 0,4% drawdown, 99,98% uptime, 38 ms, 34,2%) fixos no HTML sem fonte de dados. Falta: fonte ou rótulo mais explícito. Depende de integração futura com corretora.

### Baixo

16. [M] Três contas de teste em produção com depósitos, holds e comissões. Falta: decidir remoção. Depende de decisão de produto.
17. [M] `ordem-estado.txt` e `ordem-f06.txt` não rastreados na raiz. Falta: versionar ou ignorar.
18. [M] O ambiente ainda depende de Docker para deploy de function, que a máquina não tem. Falta: instalar Docker ou usar deploy por CI. Depende do ambiente.
19. [M] run.js e o fluxo de teste escrevem em produção. Funciona, mas sem staging dedicado o risco de resíduo é permanente. Depende de infraestrutura.

### Fora de pendência

- Migrações e banco alinhados, sem divergência de versão.
- Bateria inteira verde: TOTAL 27, FALHAS 0.

## Fechamento

- Bateria completa executada: `tests/*.js`, 27 arquivos, todos com exit 0. TOTAL=27, FALHAS=0.
- Nenhum código, migration ou dado alterado. Único arquivo escrito: `qa/ESTADO_ATUAL.md`.
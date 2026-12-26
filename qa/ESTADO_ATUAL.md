# Estado atual e pendências do CRYPTAL

## Cabeçalho

- Data do levantamento original: 26/12/2026 (America/Sao_Paulo)
- Commit base do documento: c632dcd56b9a0d3e0a59b09935285dd27ab21e91
- Commit deste fechamento: 700b894 docs: registra deploy e provas de autenticacao do fluxo asaas (F-06)
- Branch: main (tracking origin/main)
- Projeto Supabase: cryptal-prod (hmxytbtreyhqlwcugfsg), consultas somente leitura
- Este documento é diagnóstico. Nesta rodada houve escrita: migration 055 (delete de resíduo), `tests/test-conc.js` e este arquivo.

## Repositório

- Remoto: `git@github.com:cryptal-tecnologia/nexa-db.git`.
- Estrutura presente: 27 arquivos em `tests/`, 16 páginas em `web/`, 4 funções em `supabase/functions/` (asaas-webhook, email-codigo, pix-cobranca, saque-pagamento), 63 arquivos em `migrations/`.
- `package.json` sem script de teste (o campo `test` aponta para um echo que retorna exit 1). A bateria é executada arquivo a arquivo com `node`.

## Migrações

- Arquivos em `migrations/`: 63 no total, sendo 55 no padrão `NNN_nome.sql` (001 a 055 com lacuna na 020) e 8 scripts `rollback_*.sql`.
- A lacuna da versão 020 existe nos dois lados, então não é divergência.
- Última versão aplicada no remoto: 055 (limpa_residuo_conc). A 099 (validate) também consta na coluna Remote.
- Ledger sem contaminação por SQL avulso: não há `fix_rendimento`, `rollback_027` nem `t` na `schema_migrations`, diferente do que o relatório estático de 19/12 descrevia.
- Migrações e banco alinhados: 055 aparece nas colunas Local e Remote. Nenhuma migration pendente e nenhuma aplicada só no remoto.

## Limpeza do resíduo de concorrência

- `tests/test-conc.js` criava conta `t-conc-<timestamp>@exemplo.pt`, depositava, sacava e estornava duas vezes, mas nunca limpava. Cada execução deixava usuário, carteira, depósitos, saque e uma dívida aberta de 50000 em `wallet_debt`.
- Cascata confirmada no banco: `public.users.id` referencia `auth.users(id)` com `ON DELETE CASCADE`, e `public.users` cascateia para wallet_debt, wallets, deposits, withdrawals, transactions, referrals, bonuses, accrual_log, deposit_holds e email_codigos. A limpeza foi um delete único em `auth.users` filtrado por `email like 't-conc%'`.
- Migration `055_limpa_residuo_conc.sql`: delete idempotente e verificação em bloco que estoura se sobrar conta ou dívida aberta.
- Teste corrigido: no fim apaga `wallet_debt`, a conta em `public.users` e em `auth.users`, confere que sobraram 0 linhas e sai com código 1 se a limpeza falhar. A corrida em si segue igual (duas transações disputando o estorno do mesmo depósito).

### Antes × depois

| Medida | Antes | Depois |
| --- | --- | --- |
| usuários `t-conc*` (auth e public) | 26 | 0 |
| `wallet_debt` aberta (linhas / centavos) | 25 / 1.250.000 | 0 / 0 |
| `wallet_debt` total (linhas) | 51 | 0 |
| deposits | 63 | 15 |
| withdrawals | 26 | 0 |
| carteiras | 28 | 3 |
| passivo (centavos) | 6.047.439 | 6.040.029 |
| caixa medido (centavos) | -2.200.000 | 0 |
| `public.cobertura_bps()` | -3637 | 0 |

O resíduo respondia por 100% dos saques `paid` (1.300.000) e dos estornos `pix` (900.000) que entravam na conta do caixa. Sem ele, caixa 0 sobre passivo 6.040.029 dá cobertura 0.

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

### Resíduo de teste

- Removido em 26/12/2026 pela migration 055. Restaram 5 usuários reais (`juninho123@gmail.com`, `junior123@gmail.com`, `miguel123242000@gmail.com`, `nexustecilimitada@proton.me`, `t-027-1797385907548@exa.local`), 3 carteiras, 15 depósitos, 13 holds e 3 linhas em `tax_reserve`.

- `tests/test-conc.js` agora limpa a própria conta no fim. Duas execuções seguidas deixaram 0 usuários `t-conc*` e 0 `wallet_debt` aberta.

### Efeito colateral ainda vigente

- 3 contas de teste em produção (teste-padrinho, teste-afilhado, teste-neto em cryptal.local) com depósitos, holds e comissões associados. Restaram 3 carteiras de contas reais; o resíduo de concorrência saiu.

## Functions

- Implantadas no projeto (`supabase functions list`): apenas `email-codigo`, status ACTIVE, versão 3.
- Só no repositório, sem deploy: `pix-cobranca`, `asaas-webhook`, `saque-pagamento`.
- Consequência direta: depósito PIX, conciliação por webhook e pagamento de saque não rodam em produção. A tela de depósito chama `pix-cobranca`, que não está implantada.

## Números

Números pós-limpeza, coletados por consulta somente leitura em 26/12/2026. O antes está em "Limpeza do resíduo de concorrência".

- deposits total: 15. Confirmados: 12. Pendentes: 3. Estornados: 0.
- deposits com asaas_payment_id: 0 de 15.
- deposits com origem `pix`: 2 (as duas pendentes). Com origem `operar`: 13 (12 confirmados, 1 pendente).
- deposits confirmados com origem `pix`: 0. As 12 confirmações vieram do caminho `operar`.
- withdrawals total: 0. O único saque do ledger era o do teste, que foi removido com a conta.
- wallet_debt total: 0. Dívidas abertas: 0. Soma: 0.
- Holds não liberados: 13, todos de contas reais (6 de `miguel123242000@gmail.com`, 6 de `nexustecilimitada@proton.me`, 1 de `t-027-1797385907548@exa.local`).
- Wallets: 3, todas com saldo. Disponível somado 6.035.029, travado 5.000, comissão 0.
- Passivo total (disponível + travado + comissão): 6.040.029.
- Caixa medido por cobertura_bps: pix confirmado 0 menos saques pagos 0 menos estornos pix 0 = 0.
- public.cobertura_bps(): 0 (caixa zerado, passivo 6.040.029).
- Meta mínima de cobertura `cobertura_min_bps`: 3500. Resultado está 3500 bps abaixo da meta.
- reserve: 21 linhas, 18.180.238 em reserve_amount. tax_reserve: 3 linhas, 109.630.
- accrual_log: 514 linhas.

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
- Reserva e cobertura. termos.html:45 diz reserva interna de 35% e bloqueio de saque abaixo da meta. Settings reserve_pct_bps e cobertura_min_bps em 3500. Texto e settings batem; a cobertura real é 0%, abaixo da meta.

## Pendências

Ordenadas por risco. B = bloqueio operacional, M = melhoria.

### Alto

1. [B] Funções `pix-cobranca`, `asaas-webhook` e `saque-pagamento` não implantadas. Sem elas não há depósito PIX, confirmação por webhook nem pagamento de saque em produção. Falta: deploy das três funções. Depende de credencial e ambiente com Docker, que o próprio relatório aponta como ausente na máquina.
2. [B] Quatro segredos ausentes: ASAAS_API_KEY, ASAAS_WEBHOOK_TOKEN, WORKER_TOKEN, ASAAS_BASE_URL. Sem eles, mesmo com deploy, as funções quebram. Para saque ainda dependem de SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY, que existem. Falta: criar as chaves no painel Asaas e gravar via `supabase secrets set`. Depende de conta Asaas e de terceiro (Asaas) para gerar as chaves.
3. [B] Webhook do Asaas não cadastrado. A função asaas-webhook valida o header asaas-access-token, mas não há prova de cadastro do endpoint no painel Asaas. Falta: cadastrar a URL da function e o token no Asaas. Depende de conta Asaas e de deploy prévio da função.
4. [B] Cobertura de caixa zerada: cobertura_bps 0 contra meta de 3500. Caixa medido 0 e passivo 6.040.029. A limpeza do resíduo tirou o caixa do negativo (-2.200.000) e o levou a exatamente 0, ou seja, o passivo segue sem lastro externo. Falta: aporte de caixa externo ou revisão da política de saque. Depende de decisão de tesouraria, não de código.
5. [B] Zero depósitos PIX confirmados no histórico. Todos os 12 confirmados vieram do caminho `operar` (RPC que cria depósito sintético). O fluxo PIX real nunca fechou uma confirmação em produção. Falta: o mesmo conjunto do item 1 mais teste com valor real em sandbox Asaas. Depende de credencial e de terceiro.
6. [B] Todo o pagamento de saque é manual hoje: os 25 saques `paid` eram do resíduo e saíram na 055, então o ledger não tem nenhum saque no momento; a fila `cryptal-processar-fila-saque` roda a cada 10 minutos mas a function que transfere não está implantada. Falta: function implantada e credencial de transferência. Depende de terceiro (Asaas).
7. [M] Ledger ainda concentrado no caminho `operar`: 13 depósitos de origem `operar` (12 confirmados, 1 pendente), 514 accruals e 3 carteiras. O resíduo de concorrência saiu em 26/12/2026 pela 055 e o teste não volta a deixar resíduo. Falta: depósito PIX real confirmado, que depende do fluxo Asaas.

### Médio

8. [M] `wallet_debt` sem nenhuma linha aberta desde 26/12/2026: as 25 dívidas de 50.000 abertas eram todas do resíduo t-conc, somando 1.250.000, e saíram com a conta na 055. O total do histórico também zerou porque as 26 linhas já liquidadas eram do mesmo teste.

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

### Fora de pendência

- Migrações e banco alinhados, sem divergência de versão.
- `tests/test-conc.js` limpa a própria conta no fim e sai com código 1 se sobrar resíduo.

## Fechamento

- Migration 055 aplicada; diretório e remoto alinhados na versão 055.
- `node tests/test-conc.js` executado duas vezes seguidas, exit 0 nas duas, 0 usuários `t-conc*` e 0 `wallet_debt` aberta ao fim.
- Bateria completa executada: `tests/*.js`, 27 arquivos, todos com exit 0. TOTAL=27, FALHAS=0.
- Cobertura depois da limpeza: 0 (não negativa), caixa medido 0. A meta de 3500 segue não atingida.


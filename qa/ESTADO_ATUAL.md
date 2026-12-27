# Estado atual e pendências do CRYPTAL

## Cabeçalho

- Data do levantamento original: 26/12/2026 (America/Sao_Paulo)
- Commit base do documento: c632dcd56b9a0d3e0a59b09935285dd27ab21e91
- Commit deste fechamento: 89bc329 docs: diagnostico do accrual acima do esperado
- Branch: main (tracking origin/main)
- Projeto Supabase: cryptal-prod (hmxytbtreyhqlwcugfsg), busca da chave Asaas em 27/12/2026; no banco so houve um evento sintetico de webhook, ja apagado
- Este documento e diagnostico. Em 27/12/2026 houve escrita so em documentacao: `qa/ASAAS_PENDENTE.md`, `qa/ROTEIRO_TESTE_ASAAS.md` e `qa/ESTADO_ATUAL.md`. Nenhum saldo, funcao ou migration foi alterado; a busca da `ASAAS_API_KEY` cobriu env, arquivos locais, historico do git e `rg` na arvore e nao achou a chave. O passo a passo do que falta esta em `qa/ASAAS_PENDENTE.md`.

## Repositório

- Remoto: `git@github.com:cryptal-tecnologia/nexa-db.git`.
- Estrutura presente: 27 arquivos em `tests/`, 16 páginas em `web/`, 4 funções em `supabase/functions/` (asaas-webhook, email-codigo, pix-cobranca, saque-pagamento), 63 arquivos em `migrations/`.
- `package.json` tem o script `test` apontando para `node tests/bateria.js`, alvo único que roda `tests/*.js` em sequência e sai no primeiro exit != 0.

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

### Fechado (1)

- F-15 (cobertura dos testes) — fechado por completo. `test-019-svc.js` troca os console.log por assert/strict com contagem e exit code; `test-restore.js` compara contagens de auth.users e prova em finally que nenhum banco temporário sobra; `npm test` vira alvo único da bateria.

### Pendente (0)

Nenhum item marcado como pendente no relatório.

### Aberto (0)

Nenhum item marcado como aberto no relatório.

### Itens não fechados

- Nenhum. O residual do F-15 em `test-019-svc.js` e `test-restore.js` foi fechado em 26/12/2026.

### Resíduo de teste

- Removido em 26/12/2026 pela migration 055. Restaram 5 usuários reais (`juninho123@gmail.com`, `junior123@gmail.com`, `miguel123242000@gmail.com`, `nexustecilimitada@proton.me`, `t-027-1797385907548@exa.local`), 3 carteiras, 15 depósitos, 13 holds e 3 linhas em `tax_reserve`.

- `tests/test-conc.js` agora limpa a própria conta no fim. Duas execuções seguidas deixaram 0 usuários `t-conc*` e 0 `wallet_debt` aberta.

### Efeito colateral ainda vigente

- 3 contas de teste em produção (teste-padrinho, teste-afilhado, teste-neto em cryptal.local) com depósitos, holds e comissões associados. Restaram 3 carteiras de contas reais; o resíduo de concorrência saiu.

## Functions

- Implantadas no projeto (`supabase functions list`): `asaas-webhook`, `saque-pagamento` e `pix-cobranca` ACTIVE na versão 1, além de `email-codigo` ACTIVE na versão 4.
- Deploy feito com `supabase functions deploy --use-api`, sem Docker. `asaas-webhook` e `saque-pagamento` estão com JWT desligado e autenticam por token próprio em comparação de tempo constante; `pix-cobranca` exige JWT e valida o dono do depósito.
- Autenticação provada em produção por curl.exe: `pix-cobranca` sem sessão e com Bearer inválido dá 401; `asaas-webhook` sem token e com token errado dá 401 e com o token correto dá 200; `saque-pagamento` sem `x-worker-token` dá 401 e com o token correto passa da autenticação. O replay do mesmo evento devolve 200 sem duplicar crédito.
- Ressalva: não há depósito PIX real confirmado. O 200 do webhook foi com evento sintético (`pay-inexistente`), e `saque-pagamento` para em 500 com `ASAAS_API_KEY nao configurada` já depois da autenticação. A tela de depósito chama `pix-cobranca` na URL de produção do projeto.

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
- Passivo total (disponível + travado + comissão): 6.040.029. Principal aportado (soma de deposits.amount): 5.129.570. Passivo acima do principal em 910.459, aceito pela decisão de 26/12/2026, sem correção retroativa. Ver `qa/DIAGNOSTICO_ACCRUAL.md`.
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

`supabase secrets list` devolve nomes e hash, sem o valor.

- Configurados: WORKER_TOKEN, ASAAS_WEBHOOK_TOKEN e ASAAS_BASE_URL em `https://api-sandbox.asaas.com/v3`. Os demais são RESEND_API_KEY, RESEND_FROM, SUPABASE_ANON_KEY, SUPABASE_DB_URL, SUPABASE_JWKS, SUPABASE_PUBLISHABLE_KEYS, SUPABASE_SECRET_KEYS, SUPABASE_SERVICE_ROLE_KEY e SUPABASE_URL.
- WORKER_TOKEN e ASAAS_WEBHOOK_TOKEN foram gerados localmente e estão em `asaas-tokens.local.txt`, fora do git. Os valores gravados no projeto batem com esse arquivo.
- ASAAS_API_KEY continua ausente e nao existe em nenhum lugar: nao esta no env (nenhum escopo), nem no `.env`, nem no `asaas-tokens.local.txt`, nem em commit algum, nem em `.env.*`/`.secrets`/`*.local.*`. E a unica chave que falta para cobrar e transferir.
- ASAAS_BASE_URL está no sandbox e precisa ser trocada junto com uma chave de produção: chave de produção sobre URL de sandbox falha na autenticação do Asaas.

## Divergências de texto

Conferência de `web/index.html` e `web/termos.html` contra settings e `public.tiers`.

- Taxa × faixa. tiers tem 80, 90, 100 e 110 bps para aportes de 20.000 a 99.999, de 100.000 a 499.999, de 500.000 a 1.999.999 e acima de 2.000.000. O texto em index.html:145, index.html:201 e termos.html:39 diz "0,80% a 1,10% ao dia conforme o valor aportado". Faixa e percentuais batem.
- Ciclo. tiers tem 30, 45, 60 e 90 dias. O texto diz "30 a 90 dias" em index.html:245, index.html:258 e termos.html:39. Bate na borda, sem citar as faixas intermediárias.
- Percentual de indicação. Corrigido em 26/12/2026: index.html:251 e termos.html:43 publicam 10% no nível 1, 3% no nível 2 e 2% no nível 3, batendo com referral_n1_bps 1000, n2 300 e n3 200. `web/indicacao.html` segue carregando a tela via RPC, sem percentual fixo.
- Vest de indicação. Texto em 30 dias, setting referral_vest_days 30. Bate.
- Estorno de indicação. Corrigido em 26/12/2026: o texto cita estorno em 7 dias, setting referral_estorno_days 7. Bate.
- Depósito mínimo. Texto "a partir de R$ 200" (index.html:177), min_deposit 20000. Bate.
- Saque mínimo. Texto "R$ 50" (index.html:148, index.html:243), min_withdraw 5000. Bate.
- Cadastro com documento. Corrigido em 26/12/2026: index.html:176 deixa de dizer "sem documento" e passa a exigir e-mail, senha e CPF, coerente com o trigger users_valida_cpf (046) e com o checksum de entrar.html.
- Saque em até 24h. index.html:9 e a resposta de index.html:243 passam a citar o prazo por valor e a fila de 48h, batendo com settings. A dependência de chave e de webhook cadastrado no runtime segue como pendência própria (itens 2 e 3).
- Crédito do rendimento. Corrigido em 26/12/2026: index.html:178 e termos.html:39 alinham o discurso e mantêm "1% ao dia" como taxa, dizendo que o crédito é fracionado e entra de hora em hora, o mesmo do cron horário e de index.html:242.
- "Operação 24h" e "latência 38 ms", "uptime 99,98%", "assertividade 71%", "drawdown 0,4%": valores fixos no HTML, sem fonte de dados no repositório. Continuam como referência declarada.
- Reserva e cobertura. termos.html:45 diz reserva interna de 35% e bloqueio de saque abaixo da meta. Settings reserve_pct_bps e cobertura_min_bps em 3500. Texto e settings batem; a cobertura real é 0%, abaixo da meta.

## Pendências

Ordenadas por risco. B = bloqueio operacional, M = melhoria.

### Alto
1. [B] O diagnostico de accrual esta fechado e aceito, sem correcao retroativa. Os saldos existentes ficam como estao e nenhuma funcao ou migration de accrual entra agora. A regra vigente (carry e divisor 240000 sobre holds) ja e a correta e vale para contas novas a partir de agora. Ver `qa/DIAGNOSTICO_ACCRUAL.md`, secao "Decisao de 26/12/2026". Depende de nada.
2. [B] Funcoes do fluxo Asaas implantadas com `supabase functions deploy --use-api`, sem Docker: asaas-webhook, pix-cobranca e saque-pagamento ACTIVE na versao 1, JWT desligado nas duas de servico. Autenticacao provada em 27/12/2026 por curl.exe: pix-cobranca sem sessao 401 e Bearer invalido 401, asaas-webhook sem token 401 e com o token correto 200 (evento sintetico gravado e apagado), saque-pagamento sem `x-worker-token` 401 e com o token correto 500 por chave ausente. Falta: cobranca real ponta a ponta, que depende dos itens 3 e 4. Roteiro e passo a passo em `qa/ROTEIRO_TESTE_ASAAS.md` e `qa/ASAAS_PENDENTE.md`.
3. [B] ASAAS_API_KEY ausente, buscada em 27/12/2026 na ordem da tarefa (env, `.env`/`asaas-tokens.local.txt`, historico do git, arquivos locais, `rg` na arvore e em `C:\Users\Lucas`) e nao encontrada. E a unica chave que falta: `pix-cobranca` nao cria cobranca e `saque-pagamento` responde 500 antes de transferir. Enquanto ASAAS_BASE_URL aponta para sandbox, a chave tem de ser de sandbox, e as duas trocam juntas quando houver chave de producao. Falta: criar a conta sandbox, tirar a chave e gravar via `supabase secrets set`. Passo a passo em `qa/ASAAS_PENDENTE.md`. Depende de conta Asaas e de terceiro.
4. [B] Webhook do Asaas nao cadastrado. A funcao asaas-webhook esta ACTIVE e autentica por token (401 sem token, 200 com o token certo em 27/12/2026), mas nenhum endpoint esta registrado e nenhum evento chega. URL e token estao prontos: `https://hmxytbtreyhqlwcugfsg.supabase.co/functions/v1/asaas-webhook`, header `asaas-access-token` com o valor de `asaas-tokens.local.txt`. O cadastro e pela API `POST /v3/webhooks`, sem painel, no passo 4 de `qa/ASAAS_PENDENTE.md`. Depende da chave (item 3).
5. [B] Cobertura de caixa zerada: cobertura_bps 0 contra meta de 3500. Caixa medido 0 e passivo 6.040.029. A limpeza do resíduo tirou o caixa do negativo (-2.200.000) e o levou a exatamente 0, ou seja, o passivo segue sem lastro externo. Falta: aporte de caixa externo ou revisão da política de saque. Depende de decisão de tesouraria, não de código.
6. [B] Zero depósitos PIX confirmados no histórico. Todos os 12 confirmados vieram do caminho `operar` (RPC que cria depósito sintético). O fluxo PIX real nunca fechou uma confirmação em produção. Falta: os itens 2 e 3 mais teste com valor real em sandbox Asaas. Depende de credencial e de terceiro.
7. [B] Nenhum saque passou pelo worker automático: os 25 saques `paid` eram do resíduo e saíram na 055, então o ledger não tem saque nenhum no momento. A fila `cryptal-processar-fila-saque` roda a cada 10 minutos e chama `saque-pagamento`, mas sem ASAAS_API_KEY o worker responde 500 e nada é transferido. Falta: item 3 e um saque de teste ponta a ponta. Depende de terceiro (Asaas).

### Médio

8. [M] Ledger ainda concentrado no caminho `operar`: 13 depósitos de origem `operar` (12 confirmados, 1 pendente), 514 accruals e 3 carteiras. O resíduo de concorrência saiu em 26/12/2026 pela 055 e o teste não volta a deixar resíduo. Falta: depósito PIX real confirmado, que depende do fluxo Asaas.
9. [M] `wallet_debt` sem nenhuma linha aberta desde 26/12/2026: as 25 dívidas de 50.000 abertas eram todas do resíduo t-conc, somando 1.250.000, e saíram com a conta na 055. O total do histórico também zerou porque as 26 linhas já liquidadas eram do mesmo teste.
10. [M] F-15 e o residual dos testes fecharam em 26/12/2026: `test-019-svc.js` troca os console.log por assert/strict com contagem e exit code; `test-restore.js` compara contagens de auth.users e prova em finally que nenhum banco temporário sobra; `npm test` vira o alvo único da bateria. Sem pendência restante de teste.
11. [M] Números de performance (71% assertividade, 0,4% drawdown, 99,98% uptime, 38 ms, 34,2%) fixos no HTML sem fonte de dados. Falta: fonte ou rótulo mais explícito. Depende de integração futura com corretora.

### Baixo

12. [M] Três contas de teste em produção com depósitos, holds e comissões. Falta: decidir remoção. Depende de decisão de produto.
13. [M] `ordem-estado.txt` e `ordem-f06.txt` já estão cobertos pelo `.gitignore` (`ordem-*.txt`, linha 20), então ficam fora do índice por regra, não por esquecimento. Nada a fazer além de manter a regra; versionar só se um dia virarem artefato de projeto.
14. [M] O deploy de function não depende mais de Docker: as três funções subiram com `supabase functions deploy --use-api` em 26/12/2026, sem bundling local. Docker só volta a ser necessário se o fluxo passar a exigir build próprio.

### Fora de pendência

- Migrações e banco alinhados, sem divergência de versão.
- `tests/test-conc.js` limpa a própria conta no fim e sai com código 1 se sobrar resíduo.

## Fechamento

- Migration 055 aplicada; diretório e remoto alinhados na versão 055.
- `node tests/test-conc.js` executado duas vezes seguidas, exit 0 nas duas, 0 usuários `t-conc*` e 0 `wallet_debt` aberta ao fim.
- Bateria completa executada pelo alvo novo: `npm test` roda `tests/*.js` em sequência e sai no primeiro exit != 0. Resultado: 27 arquivos, exit 0, 0 falhas, nenhum banco `nexa_restore_*` sobrando.
- Cobertura depois da limpeza: 0 (não negativa), caixa medido 0. A meta de 3500 segue não atingida.


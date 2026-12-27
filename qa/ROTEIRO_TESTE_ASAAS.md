# Roteiro de teste ponta a ponta do Asaas em sandbox

Data: 26/12/2026 (America/Sao_Paulo). Projeto: cryptal-prod (`hmxytbtreyhqlwcugfsg`).

Objetivo: provar o fluxo PIX completo em sandbox, do cadastro ao saque pago, com o dinheiro fictício do Asaas. Executar assim que a `ASAAS_API_KEY` de sandbox existir. Nenhum passo altera código, função ou migration.

Convenção dos comandos: `node scripts/q.js "<sql>"` usa a conexão do `.env` e imprime as linhas em JSON. `<email>` é o e-mail da conta de teste criada no passo 1. Diferente de `tests/test-asaas.js`, o `q.js` não abre transação: os poucos comandos de escrita alteram o banco na hora. Faça backup se quiser reverter, e use `<email>` sempre entre aspas simples.

## 0. Pré-requisitos

Todos precisam estar verdadeiros antes do passo 1. Se qualquer um falhar, pare e resolva.

- [ ] Conta Asaas de sandbox **ainda nao criada**. A chave vai em `asaas-tokens.local.txt`, linha `ASAAS_API_KEY=`, e o passo a passo esta em `qa/ASAAS_PENDENTE.md`. A chave de sandbox comeca com `aact_hmlg_`.
- [x] `ASAAS_BASE_URL` gravada em `https://api-sandbox.asaas.com/v3` (hash `912ef5ca`, conferido em 27/12/2026).
- [ ] `ASAAS_API_KEY` gravada com a chave de sandbox: `supabase secrets set ASAAS_API_KEY=<chave>`. Em 27/12/2026 a chave foi buscada em env, `.env`, `asaas-tokens.local.txt`, historico do git e `rg` na arvore e nao existe em lugar nenhum. `pix-cobranca` e `saque-pagamento` respondem 500 com `ASAAS_API_KEY nao configurada` enquanto ela faltar.
- [x] `ASAAS_WEBHOOK_TOKEN` gravado com o valor de `asaas-tokens.local.txt`. O SHA-256 do arquivo bate com o hash do segredo (`b051cb78`) e a function responde 401 sem token e 200 com o token certo, conferido em 27/12/2026.
- [x] `WORKER_TOKEN` gravado com o valor do mesmo arquivo. O SHA-256 bate (`7c7df8d5`); sem `x-worker-token` da 401 e com ele passa da autenticacao, conferido em 27/12/2026.
- [ ] Webhook **nao cadastrado** ainda. A function esta ACTIVE, mas nenhum endpoint esta registrado: sem chave nao da para chamar a API. URL e token estao prontos: `https://hmxytbtreyhqlwcugfsg.supabase.co/functions/v1/asaas-webhook`, header `asaas-access-token` com o valor de `ASAAS_WEBHOOK_TOKEN`. O cadastro pela API (sem painel) esta no passo 4 de `qa/ASAAS_PENDENTE.md`.
- [x] `ASAAS_WEBHOOK_TOKEN` e `WORKER_TOKEN` no arquivo sao os mesmos gravados no projeto, conferido por SHA-256 em 27/12/2026. Token divergente da 401 no webhook e no worker, e o evento se perde.
- [x] Site publicado: `https://cryptal-tecnologia.github.io/nexa-db/` responde 200 e `/entrar.html` responde 200, conferido em 27/12/2026.
- [x] CPF valido de teste, checksum modulo 11 e fora de `public.users`, ja gerado: `12075786496`.

Estado conhecido do banco antes do teste, para comparacao (medido em 27/12/2026 12:22): 15 depositos, 0 com `asaas_payment_id`, 0 PIX confirmados, 0 saques, 3 carteiras, passivo 6.107.093, 0 holds. O passivo subiu em relacao aos 6.040.029 de 26/12 por accrual, nao por escrita de teste. Anote os numeros do passo 5 e compare com estes.

## 1. Cadastro e login pela tela

Tela: `https://cryptal-tecnologia.github.io/nexa-db/entrar.html`, aba de cadastro.

1. Preencher nome, CPF de teste, e-mail novo (padrão `t-asaas-<timestamp>@exa.local`), senha de 6 ou mais caracteres.
2. Marcar a declaração e clicar em "Criar conta".
3. Se a confirmação de e-mail estiver ligada, a tela mostra "Conta criada. Confirme o e-mail antes de entrar." Abrir o e-mail, confirmar e entrar em `entrar.html`. Se a sessão veio direto, a tela já leva ao `dashboard.html`.

Conferência:

```
node scripts/q.js "select u.id, u.cpf, u.email, w.saldo_disponivel, w.saldo_travado from public.users u join public.wallets w on w.user_id = u.id where u.email = '<email>'"
```

Esperado: 1 linha, `cpf` com os 11 dígitos informados, `saldo_disponivel` 0 e `saldo_travado` 0. Carteira nasce com o cadastro.

Se o CPF estiver com checksum errado, o trigger `users_valida_cpf` (046) estoura 23514 e o cadastro falha com "CPF invalido". Confira o dígito antes de seguir.

## 2. Depósito de R$ 200 pela tela de depósito

Tela: `https://cryptal-tecnologia.github.io/nexa-db/deposito.html`.

1. Valor `200,00` e o mesmo CPF do cadastro.
2. Clicar em "Registrar depósito".

A tela cria o depósito em `deposits` e chama `pix-cobranca` em seguida. O mínimo é 20.000 centavos, então 200,00 é o menor valor aceito. Acima de 5 depósitos em 60 segundos o rate limit barra com 23514.

Conferência:

```
node scripts/q.js "select id, amount, status, origem, asaas_payment_id, confirmed_at from public.deposits where user_id = (select id from public.users where email = '<email>') order by created_at desc limit 1"
```

Esperado: `amount` 20000, `status` pending, `origem` já trocada para `pix` no passo 3, `asaas_payment_id` ainda nulo (ele entra no passo 3) e `confirmed_at` nulo.

## 3. Conferir payload PIX e gravação do payment id

A própria tela mostra QR e código copia-e-cola quando a cobrança é criada. Deve aparecer contagem de expiração de 30 minutos (`asaas_pix_expira_min`).

Conferência:

```
node scripts/q.js "select id, status, origem, asaas_payment_id from public.deposits where user_id = (select id from public.users where email = '<email>') order by created_at desc limit 1"
```

Esperado: `asaas_payment_id` preenchido com um id `pay_...` do sandbox e `origem` igual a `pix`.

Se a tela cair em "O codigo PIX sera exibido assim que a cobranca for gerada", a cobrança falhou. Vá à seção de falhas esperadas, confira o código HTTP e o corpo devolvido.

## 4. Pagar o PIX no sandbox do Asaas

1. Entrar no painel Asaas **sandbox** com a conta de teste.
2. Em Cobranças, localizar a cobrança do valor 200,00 (referência externa é o id do depósito).
3. Simular o pagamento do PIX pela própria tela do sandbox.

O Asaas dispara o webhook para a function. O evento chega no máximo em poucos segundos; se o painel permitir reenvio manual, use o reenvio em vez de criar cobrança nova.

## 5. Conferir evento, status, saldo e bônus

Conferir o evento recebido:

```
node scripts/q.js "select event_id, event_type, deposit_id, recebido_em, processado_em, erro from public.webhook_events order by id desc limit 5"
```

Esperado: 1 linha nova com `event_type` `PAYMENT_RECEIVED` ou `PAYMENT_CONFIRMED`, `deposit_id` igual ao depósito do passo 2, `processado_em` preenchido e `erro` nulo.

Conferir o depósito e o crédito:

```
node scripts/q.js "select d.status, d.confirmed_at, d.asaas_payment_id, w.saldo_disponivel, w.saldo_travado from public.deposits d join public.wallets w on w.user_id = d.user_id where d.id = (select id from public.deposits where user_id = (select id from public.users where email = '<email>') order by created_at desc limit 1)"
```

Esperado: `status` `confirmed`, `confirmed_at` preenchido, `saldo_disponivel` 20000, `saldo_travado` 1000 (bônus de 5% por `bonus_first_deposit_bps` 500).

Conferir bônus e hold:

```
node scripts/q.js "select b.amount, b.locked_until, b.unlocked, h.amount as hold, h.release_at, h.released from public.bonuses b join public.deposit_holds h on h.deposit_id = b.deposit_id where b.user_id = (select id from public.users where email = '<email>')"
```

Esperado: 1 linha, bônus 1000 travado por 30 dias (`bonus_lock_days`), hold de 20000 com `release_at` em 30 dias (`hold_days`) e `released` falso.

Conferir o ledger:

```
node scripts/q.js "select type, amount, column_affected, note from public.transactions where user_id = (select id from public.users where email = '<email>') order by created_at"
```

Esperado: 2 linhas, `deposit` +20000 em `saldo_disponivel` e `bonus` +1000 em `saldo_travado`.

O depósito confirmado também entra 20000 no caixa de `cobertura_bps()` por ser `origem = 'pix'`.

## 6. Replay do mesmo evento, prova de que o saldo não dobra

Reenviar para a function o mesmo JSON do evento gravado em `webhook_events.payload`, sem mudar o `id`:

```
$idEv = (node scripts/q.js "select event_id from public.webhook_events order by id desc limit 1" | ConvertFrom-Json)[0].event_id
$ev = (node scripts/q.js "select payload from public.webhook_events where event_id = '$idEv'" | ConvertFrom-Json)[0].payload | ConvertTo-Json -Depth 20 -Compress
$tok = (Get-Content asaas-tokens.local.txt | Select-String '^ASAAS_WEBHOOK_TOKEN=' | ForEach-Object { $_.Line -replace '^ASAAS_WEBHOOK_TOKEN=','' })
(Invoke-RestMethod -Method Post -Uri 'https://hmxytbtreyhqlwcugfsg.supabase.co/functions/v1/asaas-webhook' -Headers @{ 'asaas-access-token' = $tok } -ContentType 'application/json' -Body $ev) | ConvertTo-Json -Compress
```

Esperado: corpo `{"ok":true,"duplicado":true}`.

Prova no banco:

```
node scripts/q.js "select (select count(*) from public.webhook_events) ev, (select saldo_disponivel from public.wallets where user_id = (select id from public.users where email = '<email>')) disp, (select saldo_travado from public.wallets where user_id = (select id from public.users where email = '<email>')) trav, (select count(*) from public.transactions where user_id = (select id from public.users where email = '<email>')) tx, (select count(*) from public.bonuses where user_id = (select id from public.users where email = '<email>')) bonus"
```

Esperado: mesmas contagens do passo 5, `disp` ainda 20000, `trav` ainda 1000. O `event_id` é único em `webhook_events` e `webhook_registrar` devolve falso na repetição.

## 7. Saque de teste e prova da transferência

O saque disponível é o saldo livre: 20.000 de depósito mais 1.000 de bônus ficam em hold de 30 dias, então use 5.000 (mínimo de `min_withdraw`). Confira antes:

```
node scripts/q.js "select w.saldo_disponivel, coalesce((select sum(h.amount) from public.deposit_holds h where h.user_id = w.user_id and not h.released),0) hold, w.saldo_disponivel - coalesce((select sum(h.amount) from public.deposit_holds h where h.user_id = w.user_id and not h.released),0) livre from public.wallets w where w.user_id = (select id from public.users where email = '<email>')"
```

Esperado: `livre` 5000 ou mais. Abaixo de 5.000, aguarde o accrual horário entrar.

Pela tela `https://cryptal-tecnologia.github.io/nexa-db/saque.html`, método PIX, chave de destino igual ao CPF de teste, valor 50,00, confirmar. A tela cria a linha em `withdrawals` e trava o valor.

Atenção ao caminho de pagamento. Com cobertura abaixo de `cobertura_min_bps` 3500, o trigger `withdrawals_blindado` marca o saque como fila: `queue_position` preenchido, `promised_at` em 48h. O worker `cryptal-processar-fila-saque` roda a cada 10 minutos e chama `saque-pagamento`. São dois caminhos possíveis, use o que o banco indicar:

```
node scripts/q.js "select id, amount, status, queue_position, promised_at, asaas_transfer_id from public.withdrawals where user_id = (select id from public.users where email = '<email>') order by requested_at desc limit 1"
```

`queue_position` nulo é caminho A, preenchido é caminho B.

- Caminho A, saque imediato (fora da fila): o worker aparece no próximo tick de 10 minutos. Espere e confira abaixo. Se não quiser esperar, dispare: `Invoke-RestMethod -Method Post -Uri 'https://hmxytbtreyhqlwcugfsg.supabase.co/functions/v1/saque-pagamento' -Headers @{ 'x-worker-token' = '<WORKER_TOKEN>' }`.
- Caminho B, saque em fila: o worker processa a fila real por `queue_position` sem precisar do disparo. Confira no próximo tick.

Conferência final, caminho A ou B:

```
node scripts/q.js "select id, status, asaas_transfer_id, paid_at, queue_position from public.withdrawals where user_id = (select id from public.users where email = '<email>') order by requested_at desc limit 1"
```

Esperado: `status` `paid`, `paid_at` preenchido, `asaas_transfer_id` com id `tra_...`. No painel Asaas sandbox, a transferência aparece em Transferências com o mesmo id.

Conferência da carteira:

```
node scripts/q.js "select saldo_disponivel, saldo_travado from public.wallets where user_id = (select id from public.users where email = '<email>')"
```

Esperado: `saldo_travado` 1000, só o bônus restante, e `saldo_disponivel` 15000. O saque consome o travado na liquidação, então o total cai 5000, exatamente o valor pago.

## Limpeza da conta de teste

Ordem obrigatória, para não deixar evento órfão nem saldo fantasma. `webhook_events.deposit_id` é `ON DELETE SET NULL`, por isso o evento é apagado antes da conta. Se um `delete` falhar, pare e repita do ponto que falhou antes de apagar a conta.

1. No painel Asaas sandbox, cancelar a cobrança PIX que não foi paga, se houver. O saque pago fica como está, é dinheiro fictício.
2. Apagar os eventos do teste:

```
node scripts/q.js "delete from public.webhook_events where deposit_id in (select id from public.deposits where user_id = (select id from public.users where email = '<email>'))"
```

3. Apagar a conta pelo `auth.users`. A cascata leva `users`, `wallets`, `deposits`, `deposit_holds`, `withdrawals`, `transactions`, `bonuses`, `accrual_log`, `referrals` e `email_codigos`:

```
node scripts/q.js "delete from auth.users where email = '<email>'"
```

4. Conferir que não sobrou nada:

```
node scripts/q.js "select (select count(*) from public.users where email = '<email>') usr, (select count(*) from public.wallets w join public.users u on u.id = w.user_id where u.email = '<email>') wal, (select count(*) from public.webhook_events where deposit_id is null and recebido_em > now() - interval '1 day') ev_orfao"
```

Esperado: 0, 0 e 0. Se `ev_orfao` não for 0, apague as linhas de `webhook_events` com `processado_em` recente e `deposit_id` nulo.

5. Devolver o banco ao estado anterior: conferir que os totais de depósitos, saques, carteiras e passivo voltaram aos números do começo do documento. Passivo igual a 6.040.029 é o certo, sem o depósito de teste.

6. A `ASAAS_API_KEY` fica gravada para os testes seguintes. Remova com `supabase secrets unset ASAAS_API_KEY` só junto da troca para produção de `ASAAS_BASE_URL`.

## Falhas esperadas e o que cada código significa

O código vem da function ou repassado do Asaas no corpo `error`. Não confunda com erro de tela: os passos 3, 5 e 7 falham antes de escrever.

- 401 do Asaas por chave/URL trocadas: chave de produção sobre `ASAAS_BASE_URL` de sandbox, ou o contrário, ou chave revogada. Sintoma: `pix-cobranca` devolve o corpo do Asaas com 401 e o depósito fica sem `asaas_payment_id`. Chave e URL trocam sempre juntas. 401 também aparece no webhook quando o `asaas-access-token` não bate com `ASAAS_WEBHOOK_TOKEN`, e no worker quando falta `x-worker-token`.
- 400 por CPF inválido: a function recebe CPF sem 11 dígitos (`CPF obrigatorio com 11 digitos`) ou o Asaas recusa o `cpfCnpj` na criação do cliente. Antes disso o banco já barra no cadastro pelo checksum do trigger 046. Corrija o CPF e registre outro depósito; o depósito que falhou fica pending e pode ser reaproveitado com o CPF certo na mesma cobrança.
- 409 por depósito já cobrado: a function só cobra depósito com `status = 'pending'`. 409 aparece ao chamar `pix-cobranca` para depósito `confirmed`, `failed` ou `refunded`. Para o mesmo depósito ainda pending com `asaas_payment_id` gravado, a function reaproveita a cobrança e devolve o mesmo payload em vez de 409. No webhook, repetição não é 409: devolve 200 com `duplicado: true`.
- 500 por segredo ausente: `ASAAS_API_KEY nao configurada` em `pix-cobranca` e `saque-pagamento`, `ASAAS_WEBHOOK_TOKEN nao configurado` no webhook, `token do worker nao configurado` no `saque-pagamento`. É sempre segredo vazio no runtime, não falha de lógica. Grave o segredo e repita.

Outros códigos que podem aparecer e o que são:

- 403 `deposito de outro usuario`: sessão de uma conta chamando cobrança de depósito de outra.
- 404 `deposito inexistente`: id errado no corpo.
- 502 `falha ao criar cliente no Asaas`, `falha ao criar cobranca no Asaas`, `Asaas nao devolveu payload PIX`: o Asaas recusou ou não respondeu. O corpo traz a mensagem original.
- 429 do Asaas: limite de requisições do sandbox. Espere e repita.
- 23514 no banco: rate limit de depósito (5 em 60s) ou de saque (3 em 60s), ou saque acima do saldo livre. Não é falha do Asaas.
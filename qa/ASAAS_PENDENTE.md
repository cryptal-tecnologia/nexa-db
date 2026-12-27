# Asaas — o que falta para a cobrança funcionar

Levantamento de 27/12/2026 (America/Sao_Paulo), projeto cryptal-prod (`hmxytbtreyhqlwcugfsg`).

Conclusão: **falta a `ASAAS_API_KEY` de sandbox**. Sem ela não há como validar a chave, gravar o segredo, cadastrar o webhook pela API nem gerar um PIX de teste. O resto do encanamento já está pronto e foi provado agora: functions ACTIVE, token de webhook batendo, `ASAAS_BASE_URL` no sandbox e site no ar.

## Busca da chave

Ordem da tarefa, executada até o fim:

| Passo | Onde | Resultado |
|---|---|---|
| a | `Env:ASAAS_API_KEY` (Process, User, Machine) | vazio nos três escopos |
| b | `.env` e `asaas-tokens.local.txt` | só os tokens de worker e webhook, nenhuma `ASAAS_API_KEY` |
| c | `git log --all -S 'aact_'` | um único commit, `83b6def`, e o `git grep` mostra que a ocorrência é só o texto do roteiro (`aact_hmlg_` como exemplo), não uma chave |
| d | `.env.*`, `.secrets`, `*.local.*` na raiz e em `scripts/` | só `.env.example` com `ASAAS_API_KEY=` vazio |
| extra | `rg` na árvore inteira do repo e em `C:\Users\Lucas` (fora de node_modules, .git, AppData e Codex) | nenhum `aact_`. As únicas ocorrências em `C:\Users\Lucas` são histórico de sessão citando o prefixo |

Nada de chave em `qa/`, `backups/`, `_snap/`, `logs/` nem `supabase/.temp/`.

## Estado verificado agora

Segredos do projeto (`supabase secrets list`, só nome e hash):

- `ASAAS_BASE_URL` = hash `912ef5ca…e379d99`, gravado em 26/12/2026 02:09, valor `https://api-sandbox.asaas.com/v3`.
- `ASAAS_WEBHOOK_TOKEN` = hash `b051cb78…1d420c2b`, gravado em 26/12/2026 02:09. **Bate** com o valor de `asaas-tokens.local.txt` (SHA-256 idêntico).
- `WORKER_TOKEN` = hash `7c7df8d5…88df1c8c`, gravado em 26/12/2026 02:09. **Bate** com o valor de `asaas-tokens.local.txt`.
- `ASAAS_API_KEY`: **ausente**.

Provas por `curl.exe` na base `https://hmxytbtreyhqlwcugfsg.supabase.co/functions/v1/`:

- `asaas-webhook` sem `asaas-access-token` = 401. Com o token do arquivo = 200, corpo `{"ok":true,"ignorado":"deposito nao encontrado"}` (evento sintético, já apagado de `webhook_events`).
- `saque-pagamento` sem `x-worker-token` = 401. Com o token = 500, corpo `{"erro":"ASAAS_API_KEY nao configurada"}`. É a prova de que a autenticação passa e o que falta é a chave.
- `pix-cobranca` sem sessão = 401. Com Bearer inválido = 401 do gateway (`UNAUTHORIZED_INVALID_JWT_FORMAT`). Com JWT válido o caminho cai no mesmo 500 de segredo ausente.

Outros fatos do ambiente:

- Site publicado: `https://cryptal-tecnologia.github.io/nexa-db/` = 200 e `/entrar.html` = 200.
- Banco no estado inicial: 15 depósitos, 0 com `asaas_payment_id`, 3 pendentes, 0 saques, 3 carteiras. `webhook_events` com 0 linhas.
- `ASAAS_BASE_URL` é sandbox, então a chave tem de ser de sandbox (prefixo `aact_hmlg_`). Chave de produção sobre URL de sandbox dá 401.
- O cron `cryptal-processar-fila-saque` roda a cada 10 minutos e aparece como `succeeded` com `1 row` no `cron.job_run_details` mesmo com a function em 500: o `processar_fila_saque()` só promove a fila no banco e não lê a resposta da function. Fila vazia hoje, então nada se perde.
- CPF de teste já gerado, válido por módulo 11 e fora de `public.users`: `12075786496`.

## O que falta, na ordem

### 1. Conta sandbox e chave (bloqueia o resto)

1. Criar (ou entrar em) a conta de sandbox em `https://sandbox.asaas.com`. A conta de produção não serve para a URL atual.
2. No painel sandbox, ir em Integrações → Chave de API e copiar a chave. Ela começa com `aact_hmlg_`.
3. Guardar em `asaas-tokens.local.txt`, fora do git, numa linha `ASAAS_API_KEY=...`, junto dos outros tokens.
4. Carregar na sessão do PowerShell e conferir só as pontas (12 primeiros e 4 últimos caracteres):

```powershell
$env:ASAAS_API_KEY = '<chave>'
$k = $env:ASAAS_API_KEY
"$($k.Substring(0,12))...$($k.Substring($k.Length-4))"
```

### 2. Validar a chave contra o sandbox

```powershell
curl.exe -s -o NUL -w "%{http_code}`n" -H "access_token: $env:ASAAS_API_KEY" "https://api-sandbox.asaas.com/v3/customers?limit=1"
```

200 = chave boa, seguir. 401 = chave inválida ou de produção sobre URL de sandbox: refazer o passo 1.

### 3. Gravar o segredo na function

```powershell
supabase secrets set ASAAS_API_KEY=$env:ASAAS_API_KEY --yes
supabase secrets list
```

Conferir que `ASAAS_API_KEY` aparece na lista. O runtime pega o valor novo no próximo cold start.

Reconferir a prova que hoje falha com 500:

```powershell
$w = (Select-String -Path .\asaas-tokens.local.txt -Pattern '^WORKER_TOKEN=(.+)$').Matches[0].Groups[1].Value.Trim()
curl.exe -s -o NUL -w "%{http_code}`n" -H "x-worker-token: $w" "https://hmxytbtreyhqlwcugfsg.supabase.co/functions/v1/saque-pagamento"
```

Esperado: sai de 500 e passa a responder 200 com a fila vazia.

### 4. Cadastrar o webhook pela API

Definir o token de webhook a partir do arquivo (o SHA-256 deve comecar com `b051cb78`) e gravar `_wh.json` em UTF-8 sem BOM:

```powershell
$env:ASAAS_WEBHOOK_TOKEN = (Select-String -Path .\asaas-tokens.local.txt -Pattern '^ASAAS_WEBHOOK_TOKEN=(.+)$').Matches[0].Groups[1].Value.Trim()
$wh = @"
{
  "name": "cryptal",
  "url": "https://hmxytbtreyhqlwcugfsg.supabase.co/functions/v1/asaas-webhook",
  "email": "nexustecilimitada@proton.me",
  "enabled": true,
  "interrupted": false,
  "apiVersion": "3",
"authToken": "$env:ASAAS_WEBHOOK_TOKEN",
  "sendType": "SEQUENTIALLY",
  "events": ["PAYMENT_RECEIVED","PAYMENT_CONFIRMED","PAYMENT_REFUNDED","PAYMENT_OVERDUE","PAYMENT_DELETED","PAYMENT_DECLINED"]
}
"@
[IO.File]::WriteAllText((Join-Path (Get-Location) '_wh.json'), $wh, (New-Object Text.UTF8Encoding($false)))
curl.exe -s -X POST "https://api-sandbox.asaas.com/v3/webhooks" -H "access_token: $env:ASAAS_API_KEY" -H "Content-Type: application/json" --data-binary "@_wh.json"
```

O e-mail é o `ALERT_TO` do `.env`; se a conta sandbox tiver outro responsável, trocar antes de enviar. Se o Asaas recusar campo, ler `errors[].description`, ajustar o JSON e repetir. O `authToken` é o header que a function confere (`asaas-access-token`) e precisa ser byte a byte igual ao segredo gravado.

### 5. Confirmar o cadastro

```powershell
curl.exe -s -H "access_token: $env:ASAAS_API_KEY" "https://api-sandbox.asaas.com/v3/webhooks"
```

Esperado: o endpoint com `enabled: true` e a lista de eventos. Imprimir só `id`, `url` e `enabled`. Se já existir um webhook antigo apontando para a mesma URL, apagar o duplicado com `DELETE /v3/webhooks/{id}` — o Asaas dispara duas vezes e o replay é tratado, mas fica sujeira.

### 6. Prova real de cobrança, sem navegador

Criar conta confirmada pela Admin API (a service_role sai de `supabase projects api-keys`; não colar no git):

```powershell
$svc = '<service_role>'
$base = 'https://hmxytbtreyhqlwcugfsg.supabase.co'
$email = "t-asaas-$([DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds())@exa.local"
$senha = 'TesteAsaas#2026'
$cpf = '12075786496'
$corpo = @{ email = $email; password = $senha; email_confirm = $true; user_metadata = @{ cpf = $cpf } } | ConvertTo-Json -Compress
[IO.File]::WriteAllText((Join-Path (Get-Location) '_u.json'), $corpo, (New-Object Text.UTF8Encoding($false)))
curl.exe -s -X POST "$base/auth/v1/admin/users" -H "apikey: $svc" -H "Authorization: Bearer $svc" -H "Content-Type: application/json" --data-binary "@_u.json"
```

Login, guardar o JWT e criar o depósito pendente de 20000 com o próprio token (RLS exige `user_id = auth.uid()`):

```powershell
$login = @{ email = $email; password = $senha } | ConvertTo-Json -Compress
[IO.File]::WriteAllText((Join-Path (Get-Location) '_l.json'), $login, (New-Object Text.UTF8Encoding($false)))
$tok = (curl.exe -s -X POST "$base/auth/v1/token?grant_type=password" -H "apikey: $svc" -H "Content-Type: application/json" --data-binary "@_l.json" | ConvertFrom-Json).access_token
$uid = (curl.exe -s "$base/auth/v1/user" -H "apikey: $svc" -H "Authorization: Bearer $tok" | ConvertFrom-Json).id
```

O perfil e a carteira nascem por trigger. Pegar o `asaas_customer_id` nulo e inserir o depósito:

```powershell
$dep = @{ user_id = $uid; amount = 20000; method = 'pix'; status = 'pending' } | ConvertTo-Json -Compress
[IO.File]::WriteAllText((Join-Path (Get-Location) '_d.json'), $dep, (New-Object Text.UTF8Encoding($false)))
curl.exe -s -X POST "$base/rest/v1/deposits" -H "apikey: $svc" -H "Authorization: Bearer $tok" -H "Content-Type: application/json" -H "Prefer: return=representation" --data-binary "@_d.json"
```

Com o id do depósito em mão, cobrar:

```powershell
$cob = @{ deposit_id = '<id do deposito>' } | ConvertTo-Json -Compress
[IO.File]::WriteAllText((Join-Path (Get-Location) '_c.json'), $cob, (New-Object Text.UTF8Encoding($false)))
curl.exe -s -X POST "https://hmxytbtreyhqlwcugfsg.supabase.co/functions/v1/pix-cobranca" -H "Authorization: Bearer $tok" -H "Content-Type: application/json" --data-binary "@_c.json"
```

Esperado: corpo com `payload` copia-e-cola, `qr` em data URL e `expira`. Conferir no banco:

```
node scripts/q.js "select id, status, origem, asaas_payment_id from public.deposits where id = '<id do deposito>'"
```

Esperado: `status` pending, `origem` pix, `asaas_payment_id` com `pay_...`.

### 7. Pagamento e evento

`POST /v3/payments/{id}/pay` normalmente não existe no sandbox; tentar mesmo assim e, se der 404, pagar à mão no painel sandbox (Cobranças → achar o valor 200,00 com a referência externa igual ao id do depósito → simular pagamento). O webhook chega em segundos. Esperar até 2 minutos e conferir; sem evento nesse prazo, o cadastro do passo 5 está errado. Se o Asaas devolver 404 no `/pay`, a confirmação depende do pagamento manual no sandbox.

```
node scripts/q.js "select event_id, event_type, deposit_id, recebido_em, processado_em, erro from public.webhook_events order by id desc limit 3"
node scripts/q.js "select status, confirmed_at, asaas_payment_id from public.deposits where id = '<id do deposito>'"
```

Esperado: 1 evento `PAYMENT_RECEIVED` ou `PAYMENT_CONFIRMED` com `processado_em` preenchido e `erro` nulo, depósito `confirmed`, `confirmed_at` preenchido, carteira com 20000 disponível e 1000 travados de bônus.

### 8. Limpeza

Mesma ordem de `tests/test-asaas.js` e do fim do roteiro: apagar os `webhook_events` do depósito de teste, apagar de `auth.users` pelo e-mail (cascata leva o resto) e conferir que sobrou 0. Cancelar a cobrança não paga no painel sandbox. Deixar a `ASAAS_API_KEY` gravada: ela só sai junto da troca para produção de `ASAAS_BASE_URL`.

## Depois do teste

O `qa/ROTEIRO_TESTE_ASAAS.md` tem números de baseline velhos (passivo 6.040.029, 13 holds, 3 pendentes). O valor medido hoje é passivo 6.107.093, 0 holds, 15 depósitos e 3 pendentes — o accrual horário mexeu no saldo desde 26/12. Usar os números de hoje como comparação.

## Diferença para o roteiro

O `qa/ROTEIRO_TESTE_ASAAS.md` segue pela tela e avança até o saque no passo 7. Esta rodada parou na cobrança porque sem `ASAAS_API_KEY` nem PIX nem saque passam. Quando a chave existir, aqui fica a prova mais curta e sem navegador; o roteiro cobre tela, replay em 6 e saque em 7.

## Situação dos testes

`npm test` em 27/12/2026: 27 arquivos, `FALHAS 0`. Nenhuma alteração de código ou de banco foi necessária nesta rodada; a única escrita no banco foi um evento sintético de webhook, já apagado.
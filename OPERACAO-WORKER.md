# Operacao do worker-alertas.js

Consome a fila de falhas de cron em public.cron_failure_alerts_021, tenta enviar e-mail via Resend e controla o ciclo de vida da linha:
- claim_cron_alerts_022(lote) incrementa notify_attempts e reserva com FOR UPDATE SKIP LOCKED
- sucesso chama ack_cron_alert_022(runid), que preenche notified_at
- esgotamento chama dead_cron_alert_022(runid), que preenche dead_at e tira a linha da fila
- constantes no topo do arquivo: LOTE 10, INTERVALO_MS 60000, TENTATIVAS_POR_ENVIO 2, MAX_TENTATIVAS 5
- cada tentativa de envio que falha dorme 2s e depois 4s antes da proxima

## Rodar

    node worker-alertas.js          # laco infinito, 1 ciclo por minuto, conexao nova por ciclo
    node worker-alertas.js --once   # um ciclo e sai

--once roda o ciclo sem try/catch: erro de conexao ou de claim vira unhandled rejection e exit 1. No laco continuo o mesmo erro so e logado como [erro ciclo] e o laco segue.

Variaveis obrigatorias no .env: PGHOST, PGUSER, PGPASSWORD, PGDATABASE, RESEND_API_KEY, ALERT_TO. Sem qualquer uma delas o worker imprime [fatal] e sai com 1 antes de conectar. ALERT_FROM e opcional (default onboarding@resend.dev).

Atencao 1: a porta do banco e fixa em 6543 no codigo. PGPORT no ambiente nao muda nada.

Atencao 2: o .env e lido por parser proprio no topo do arquivo e nunca sobrescreve variavel ja definida no ambiente.

## Watchdog

guarda.ps1 sai 1 se ja houver node.exe com worker-alertas.js na CommandLine e 0 se nao houver. O claim e SKIP LOCKED, entao instancia duplicada nao gera envio dobrado, mas multiplica conexoes e divide os lotes.

## Sinais

So SIGINT e tratado: imprime [sinal] e desliga a flag do laco, encerrando depois do ciclo corrente. SIGTERM nao tem handler e mata na hora, inclusive no meio do lote (as linhas ja reservadas ficam com a tentativa consumida e voltam no proximo claim).

## Logs

[fatal] variavel ausente, [ocioso] fila vazia, [claim] lote reservado, [enviado] com runid/job/id do Resend, [erro envio] com status HTTP e trecho do corpo, [esgotado], [adiado], [erro dead], [ciclo] resumo com enviados/adiados/esgotados, [erro ciclo], [sinal].

## Diagnostico rapido

    node worker-alertas.js --once

Fila vazia imprime [ocioso]. Se attempts travar em 5 com dead_at null, conferir se a 025 esta aplicada. Se attempts subir sem dead_at, o worker nao esta chamando dead_cron_alert_022.

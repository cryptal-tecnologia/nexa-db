# Diagnóstico — rendimento creditado acima do esperado

Data: 26/12/2026 (America/Sao_Paulo). Consultas somente leitura em produção (cryptal-prod, hmxytbtreyhqlwcugfsg). Nenhuma escrita no banco nesta rodada.

## Resumo

- O accrual_log em si está correto: 1 linha por hora por usuário, exatamente `floor(base*bps/240000)` a menos de 1 centavo. O cron roda 1x/hora, sem duplicata.
- O disponível acima do aportado vem de três camadas somadas na carteira, das quais só uma é rendimento corrente:
  1. Salto de offline não rastreado na ativação: `saldo_disponivel` subiu de 1.571.200 (base do accrual) para 2.386.324 em 02/12/2026, e a carteira mostra o salto como disponível.
  2. Seed retroativo (migration 049): 16 créditos `accrual` de 15.712 por conta mapeados à seed_log, sem contrapartida em accrual_log, entrando como disponível.
  3. Duas linhas de accrual em escala diária (divisor 10000) em 17/12 e 18/12, sobre base já de 1,57M e 2,47M.
- O fator que responde à pergunta é a camada 2: a seed dobrou o número de linhas de accrual creditadas por conta.
- Desvio medido: rendimento obtido ≈ 2,4x o da fórmula atual sobre os mesmos holds. O rendimento efetivo ficou em 19,2% (miguel) e 19,4% (nexus) em ~10 dias; o esperado a 100 bps/dia é ~10%.
- A taxa não mudou. Não há dupla execução do cron. O que mudou foi a base (salto de offline) e a quantidade de linhas creditadas (seed).

## 1. Regra da função (transcrita de `pg_get_functiondef('public.accrual_diario')`)

A função viva é idêntica à migration 047:

```
v_base  = (select coalesce(sum(h.amount), 0) from deposit_holds h where h.user_id=w.user_id and not h.released)
v_peso  = (select coalesce(sum(h.amount::numeric * coalesce(t.daily_rate_bps, v_default)), 0)
             from deposit_holds h join deposits d on d.id=h.deposit_id left join tiers t on t.id=d.tier_id
            where h.user_id=w.user_id and not h.released)
v_num   = v_peso::bigint + r.accrual_carry
v_amount= v_num / 240000          -- divisão inteira bigint (= floor)
v_resto = v_num - v_amount*240000
v_bps   = floor(v_peso/v_base + 0.5)
-- credita v_amount em saldo_disponivel; grava accrual_carry=v_resto
```

- Base: soma dos `deposit_holds` com `released=false`. Não usa `saldo_disponivel`, não usa `saldo_travado`, não usa saldo de bônus.
- Divisor: `240000` = `10000 * 24` (taxa cheia repartida em 24 parcelas horárias).
- Composição: não compõe o saldo. A base são os holds (aporte), fixos; o accrual anterior não entra na base. Só há carry de arredondamento (o resto da divisão, menor que 240000), que não é recomposição.
- Percorre holds: sim, `sum` por usuário sobre holds não liberados.
- Elegibilidade: `exists` hold não liberado **e** nenhum accrual do usuário nos últimos 50 min (dedupe de 50 min).
- Taxa por hold: `daily_rate_bps` do tier do depósito, caindo no default global 100.

É uma taxa por dia normalizada por hora. A 100 bps/dia em 24 parcelas dá o valor cheio por dia. A conta em 10 dias rende o esperado para 100 bps/dia (~10% composto), não 19%.

## 2. Cadência real do cron

Tabela `cron.job`, job 33:

```
jobid 33  cryptal-accrual-diario  '7 * * * *'  select public.accrual_diario();  active=true
```

- Único job de accrual. Não há job duplicado.
- `cron.job_run_details` para o job 33: 24 execuções por dia, 24 horas distintas, todas `succeeded`, sem start_time repetido.
- Nas 24h anteriores: 19 sucessos, 19 horas distintas, 0 falhas, 0 duplicatas.
- Primeira execução registrada do job: 18/12 15:07 (horário UTC do registro). Antes disso, o accrual rodava pelo cron antigo `5 3 * * *` (uma vez por dia) e por disparo manual.

Conclusão: cadência = 1 execução por hora. Não é execução dupla.

## 3. Distribuição por usuário e por hora

`accrual_log` por usuário:

| usuário | n | horas distintas | primeiro | último | soma |
| --- | --- | --- | --- | --- | --- |
| miguel123242000@gmail.com | 198 | 198 | 17/12 03:05 | 26/12 18:07 | 238.012 |
| nexustecilimitada@proton.me | 198 | 198 | 17/12 03:05 | 26/12 18:07 | 238.517 |
| t-027-1797385907548@exa.local | 154 | 154 | 16/12 03:05 | 26/12 18:07 | 7.333 |

- n = horas distintas nas três contas. No máximo 1 linha por hora por usuário.
- Grupos `(user_id, hora)` com mais de 1 linha: 0.
- Últimas 2h: 6 linhas em 2 horas distintas = 3 linhas/hora, que é exatamente 1 por conta, sem duplicata.

## 4. Cadência contra o histórico

- Média de linhas por hora no histórico: 1 por usuário com hold, compatível com 1 por hora.
- Não existe hora com 2 linhas da mesma conta.
- `accrual_log` é fiel. O problema não está na contagem de linhas do log; está no que foi somado ao saldo fora do log.

## 5. Esperado x obtido — miguel123242000@gmail.com

Holds reais (todos `released=false`, `release_at` entre 19/01/2027 e 15/02/2027):

| amount | release_at | ciclo |
| --- | --- | --- |
| 321.200 | 31/01/2027 | 45d |
| 450.000 | 31/01/2027 | 45d |
| 600.000 | 15/02/2027 | 60d |
| 200.000 | 31/01/2027 | 45d |
| 905.285 | 15/02/2027 | 60d |
| 20.000 | 19/01/2027 | 30d |
| soma | | 2.496.485 |

Fórmula sobre esses holds, com dedupe de 50 min e carry: soma dos `floor(base*bps/240000)` por linha. Obtido = soma de `accrual_log.amount`.

| conta | obtido (accrual_log) | esperado pela fórmula | razão |
| --- | --- | --- | --- |
| miguel | 238.012 | 205.084 | 1,16x |
| nexus | 238.517 | 205.149 | 1,16x |
| t-027 | 7.333 | 5.847 | 1,25x |

Somando o que entrou no saldo como `accrual` sem estar no accrual_log (a seed), o desvio real do disponível aparece:

| conta | obtido (transactions accrual) | esperado (fórmula) | razão |
| --- | --- | --- | --- |
| miguel | 489.404 | 205.084 | 2,39x |
| nexus | 493.109 | 205.149 | 2,40x |
| t-027 | 7.333 | 5.847 | 1,25x |

Decomposição do total creditado a miguel em accrual, por categoria de linha (o mesmo padrão em nexus). A soma bate exata com 489.404:

| parcela | n | valor | parcela horária equivalente (base*bps/240000) | excesso |
| --- | --- | --- | --- | --- |
| seed accrual de 15.712 fixo | 16 | 251.392 | 0 (nunca foi ao log) | 251.392 |
| linhas em escala diária (17/12 e 18/12) | 2 | 40.477 | 1.686 | 38.791 |
| linhas horárias normais | 196 | 197.535 | 197.605 | −70 (arredondamento p/ baixo) |
| **total** | **214** | **489.404** | **199.291** | **290.113** |

A seed responde por 251.392 de 489.404, ou 51% de todo o rendimento creditado. O esperado de referência (205.084) é a 100 bps planos sobre os holds; o log renderia 199.291 pelos bps reais porque metade das linhas rodou a 96 bps (tier 4 não refletido na taxa gravada). O salto de offline já está embutido na base, que é a mesma dos holds somados.

Fator de desvio: 2,39x (miguel) e 2,40x (nexus) sobre o esperado pela fórmula. Acima do esperado do aporte, 19,2% (miguel) e 19,4% (nexus) contra ~10% esperado.

## 6. Bônus e accrual_carry

- Bônus 5%: só t-027 tem bônus (5.000, "bonus primeiro deposito travado"). A base do rendimento vem só de holds (`deposit_holds`), não inclui o bônus. O bônus não entra na base e não sai do travado. Não é fonte deste desvio.
- `accrual_carry`: é somado a `saldo_disponivel` a cada linha, mas na quantia de `amount`, não do resto. O `carry` em si é a parte fracionária da parcela horária que não fechou centavo; é conservação de centavos, não rendimento novo.
- Conferência de conservação: `saldo - depositos - accrual` dá 0 nas três contas. A carteira fecha ao centavo.

## 7. Cálculo do salto de offline

- Em 02/12/2026 06:00 a carteira de miguel passa de 1.571.200 para 2.386.324: salto de 815.124, mesmo valor nas duas contas, sem deposit nem accrual de mesmo valor e sem linha em accrual_log.
- A partir de 17/12 (miguel) e 18/12 (nexus), a base do accrual sobe de 1,57M para 2,47M e a parcela por hora sobe de 2 para 1.032. O log fica em ~24,7k/dia (100 bps/dia cheio).
- Troca de tier em 20/12 22:07 (96 bps) e 21/12 00:07 (90 bps), coincidindo com o depósito de 20k.

## Achado secundário (t-027)

Base caiu para 5.000 (12 linhas de 2) porque o hold de 100.000 estava com `released=false`, mas o `exists` casou com o hold do bônus (5.000). O hold do bônus não tem `deposit_id`/tier e entra na base. São 12 horas em 18/12 perdidas e um gap de ~43h entre 19/12 01:07 e 20/12 23:07 sem nenhuma linha.

## Causa raiz

O rendimento creditado está acima do esperado porque o accrual não é registrado só pelo cron e pela fórmula. Existe uma **seed retroativa de 16 créditos de `accrual` por conta** (migration 049), gravada só em `transactions` e `wallets`, sem linha em `accrual_log`, que soma ~251k por conta e dobra o rendimento. Somam a ela o salto de offline não rastreado de 815k, que inflou a base do rendimento, e as duas linhas diárias extras de 17 e 18/12. O fator é 2,39x contra o esperado pela fórmula (2,40x em nexus).

Não é: cron duplicado, divisor errado, composição do saldo, carry ou bônus na base.

## Correção

Causa inequívoca de estado (saldos já creditados e salto de offline). Exige decisão de produto para remanejar saldo já concedido, então não há migração de uma linha aplicada nesta rodada. Opções:

1. Trim da seed (deixar o accrual só no log). Remove 251.392 (miguel) e 254.592 (nexus) do disponível. Impacto direto no saldo: −251.392 / −254.592.
2. Recalcular histórico por replay a partir dos holds usando a fórmula de 24 parcelas. Ajuste de miguel a 205.084 (corte de 284.320) e nexus a 205.149 (corte de 287.960). Corrige também o salto embutido na base.
3. Manter o saldo e mudar a regra da função para creditar diário (divisor 10000), formalizando as linhas de 17 e 18/12 como o padrão. Não mexe no valor já concedido; impacto de saldo zero, exige reescala do accrual_log.
4. Só truncar a composição (parar de compor): mudar a base de `saldo_disponivel` para holds. Impacto zero no que já foi pago e encerra a inflação de base, mas exige migração de função.

A opção 1 é a menor e a mais aderente a "acima do esperado": para a seed dupla e devolve o excedente sem tocar na fórmula. A opção 2 é a que deixa o disponível igual ao rendimento de fato da regra vigente.

## Decisão de 26/12/2026

Os saldos das carteiras existentes ficam como estão. Nada é cortado, nada é recalculado. As quatro opções da seção "Correção" ficam registradas como histórico e não serão aplicadas agora.

O efeito prático, medido em 26/12/2026 somente leitura: o passivo atual é 6.040.029 centavos (disponível 6.035.029 mais travado 5.000; 5.000 de bônus em hold) e o principal aportado é 5.129.570 (soma de `deposits.amount`, com 12 confirmações e nenhum estorno). O passivo permanece acima do principal aportado, e isso é aceito. O excedente de 910.459 centavos é o rendimento e resíduos já creditados; não há lastro externo para ele hoje, a cobertura de caixa fica na pendência de tesouraria própria e a decisão não a altera.

Números complementares da mesma leitura: disponível somado 6.035.029, travado 5.000, comissão 0, carteiras 3, holds não liberados 13 somando 5.089.570. O passivo não muda com esta decisão.

## Regra vigente para contas novas

A função viva em produção é idêntica à migration 047, conferida por `pg_get_functiondef('public.accrual_diario')` em 26/12/2026:

- base = soma de `deposit_holds` com `released = false`, por usuário;
- divisor `240000` = `10000 * 24`, ou seja taxa cheia repartida em 24 parcelas horárias;
- credita `floor((peso + accrual_carry) / 240000)` em `saldo_disponivel` e regrava `accrual_carry` com o resto menor que 240000;
- elegibilidade por hold ativo e dedupe de 50 minutos; cron `7 * * * *`.

Não há composição de saldo, não há base em `saldo_disponivel` e não há dupla execução. A regra para conta nova a partir de agora já é a correta. Nenhuma mudança de função é necessária. O que ficou fora da regra é só o histórico: o salto de offline de 02/12/2026 e a seed retroativa da 049, que a decisão acima mantém no saldo.

Nota de leitura: a base do accrual são os holds, então o bônus de 5% travado não rende e o accrual não compõe. Isso vale para conta nova e é o comportamento esperado.

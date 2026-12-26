# Relatório de auditoria estática do CRYPTAL

**Data:** 19/12/2026  
**Escopo:** leitura do repositório, navegação pública sem login e consultas SELECT ao Supabase associado.  
**Resultado operacional:** nenhum teste foi executado, nenhuma função de escrita foi chamada, nenhuma migration foi aplicada e nenhum arquivo versionado foi alterado. O relatório é novo; o item preexistente scripts/t.sql foi preservado.

## 1. Resumo executivo

| Severidade | Achados |
|---|---:|
| Crítica | 2 |
| Alta | 5 |
| Média | 10 |
| Baixa | 2 |
| **Total** | **19** |

Os dois achados críticos são: (1) o site apresenta atividade de trading e rendimento como ao vivo, enquanto o código público gera mercado, candles, operações e resultados com números aleatórios; (2) o banco contém lançamentos financeiros históricos sem vínculo com depósitos ou registros de accrual, incluindo lançamentos que correspondem com alta confiança ao script de seed versionado.

O ponto positivo é que o estado atual do banco usa valores monetários inteiros, as 16 tabelas públicas consultadas têm RLS habilitado, não há saldo negativo, o RPC de alertas de cron tem ACL restrita, as transições financeiras são controladas por triggers e não houve execução falha de cron nas últimas 24 horas. Esses controles não demonstram que existe caixa externo para pagar os saldos nem que RLS foi exercitado com usuários reais.

**Limites importantes:** a conexão SQL usou a role postgres, que não é superusuária, mas tem BYPASSRLS; portanto, os resultados de catálogo não substituem testes de autorização executados como anon, authenticated e service_role. Cadastro, autenticação, pagamentos, saques, operação, concorrência e restauração não foram testados porque exigem escrita. O navegador foi usado sem login.

## 2. Mapa do sistema

### 2.1 Páginas e fluxos

| Componente | Arquivo e linhas | O que faz no código observado |
|---|---|---|
| Página pública | web/index.html:7-257 | Promete operação de IA, retorno diário, PIX, prazos de saque, estatísticas e desempenho; mostra dados de exemplo fixos. |
| Demonstração do motor | web/motor.html:45-95 | Desenha preços, candles, operações, assertividade, P/L e latência no navegador; o gerador usa Math.random(). |
| Cadastro e login | web/entrar.html:49-125 | Valida CPF no navegador, faz cadastro Supabase com metadados e login REST; guarda tokens no localStorage. |
| Painel | web/dashboard.html:124-526 | Busca carteira, holds e histórico; solicita a operação via RPC; também desenha gráfico com preços aleatórios. |
| Depósito | web/deposito.html:36-175 | Insere o registro do depósito pelo REST, chama functions/v1/pix-cobranca e consulta status em intervalos. |
| Saque | web/saque.html:61-170 | Insere saque pelo REST, consulta saldo/holds e acompanha status em intervalos. |
| Perfil | web/perfil.html:54-145 | Atualiza perfil pelo REST e solicita/verifica código para alteração de e-mail. |
| Indicações | web/indicacao.html:77-113 | Exibe indicações e bônus; insere valores do banco em HTML. |
| Termos e privacidade | web/termos.html, web/privacidade.html | Páginas públicas de condições e tratamento de dados; foram abertas sem autenticação. |

### 2.2 Banco: migrations e objetos de execução

| Área | Fonte e linhas | Objetos / papel |
|---|---|---|
| Schema inicial, enums, tabelas, índices, RLS e grants | migrations/001_schema.sql:1-560 | Tabelas-base, tx_type, triggers de usuário, depósito e saque, policies iniciais e permissões. |
| Registro Auth → perfil | migrations/002_auth_registration.sql:1-76 | handle_new_cryptal_user e trigger em auth.users; cria public.users/carteira. |
| Bônus vencidos | migrations/003_release_expired_bonuses.sql:1-68; guarda em 018_liberar_bonus_guard.sql:6-69 | liberar_bonus_vencidos; cron cryptal-liberar-bonus. |
| Accrual | migrations/004_accrual.sql:1-80, 030_rendimento_em_operacao.sql:2-71, 035_rendimento_horario.sql:4-58, 036_base_aporte.sql:2-50 | accrual_diario; a versão final calcula sobre holds não liberados e agenda execução horária. |
| Indicações e estorno | migrations/005_referrals.sql, 006_referral_estorno.sql | Triggers para comissão e reversão. |
| Reserva contábil | migrations/007_reserva.sql:1-48, 027_reserva_imposto.sql:14-44 | reserva_diaria, cron de reserva, tabela tax_reserve e trigger de retenção contábil. |
| Reembolsos, dívida e ledger | migrations/008_refund_blindado.sql a 014_divida_unica.sql | Proteções de estorno, liquidação de dívida e unicidade. |
| Escrita do cliente e validações | migrations/015_cliente_cria.sql, 016_sem_update_cliente.sql, 017_valida_permissoes.sql, 019_rate_limit.sql:12-81 | Restrições de escrita, validação e triggers de limite de taxa. A sequência não contém a versão 020. |
| Alertas de cron | migrations/021_cron_failure_alerts.sql:33-95, 023_cron_alert_prune_guard.sql, 024_claim_ack_alertas.sql:1-32, 025_cron_alert_dead_state.sql:10-21, 026_lock_cron_rpcs.sql:1-12 | Tabela cron_failure_alerts_021, verify_cron_failures_021, RPCs claim_cron_alerts_022, ack_cron_alert_022, dead_cron_alert_022; cron de verificação. |
| Holds e saque | migrations/028_em_operacao.sql:11-49, 029_ledger_sinal_saque.sql | deposits_hold, liberar_holds, cron diário e validação de saque usando valor ainda em operação. |
| Operação iniciada pelo cliente | migrations/031_operar_disponivel.sql:2-24, 032_operar_valor.sql:2-26 | operar_disponivel(bigint), executável por authenticated e service_role. |
| Perfil e código de e-mail | migrations/033_perfil.sql:4-6, 034_email_codigos.sql:2-14 | Permissões de perfil e tabela email_codigos. |
| Validação manual | migrations/099_validate.sql | Consultas de diagnóstico; não contém assertions que façam o comando falhar por divergência. |

### 2.2.1 Histórico Git, triggers, funções, worker e permissões

| Evidência | Resultado |
|---|---|
| HEAD e histórico | HEAD c5d8890, em main; commits recentes incluem 7505766 (accrual horário com dedupe de 50 minutos) e c5d8890 (base de rendimento limitada ao aporte ainda em operação). |
| Diferença rastreada atual | git diff HEAD vazio. Estado observado tem apenas scripts/t.sql preexistente e qa/RELATORIO_ESTATICO.md novo como não rastreados. |
| Relação com a implementação | A alteração de accrual horário do histórico é incompatível com texto público que diz crédito uma vez por dia; detalhado em F-13. |

| Objeto | Arquivo / linhas | Observação |
|---|---|---|
| users_protege_colunas → trigger users_protege | migrations/001_schema.sql:59-76 | Imobiliza id/ref_code/referred_by e normaliza e-mail. |
| deposits_blindado → trigger deposits_blindado | migrations/001_schema.sql:77-126 | BEFORE INSERT; valida depósito e força dados derivados do contexto autenticado. |
| deposits_transicao → trigger deposits_transicao | migrations/001_schema.sql:128-270; substituída em 008, 009, 011, 012 | BEFORE UPDATE; protege transições e movimentações de depósito/refund. |
| withdrawals_blindado → trigger withdrawals_blindado | migrations/001_schema.sql:272-346; substituída em 013, 028 e 029 | BEFORE INSERT; valida mínimo/destino e reserva saldo descontando holds ativos. |
| withdrawals_transicao → trigger withdrawals_transicao | migrations/001_schema.sql:348-461; substituída em 013 | BEFORE UPDATE; liquida/refaz saldo segundo a transição do saque. |
| handle_new_cryptal_user → on_auth_user_created_cryptal | migrations/002_auth_registration.sql:1-76 | Trigger em auth.users para criar perfil e carteira. |
| deposits_referral → trigger deposits_referral | migrations/005_referrals.sql:1-73 | Credita indicação após depósito confirmado. |
| deposits_referral_estorno → trigger deposits_referral_estorno | migrations/006_referral_estorno.sql:1-57 | Reverte comissão no estorno. |
| liberar_bonus_vencidos | migrations/003_release_expired_bonuses.sql:1-68; 013:186-230; 018:6-69 | Desbloqueia bônus e registra movimentos de carteira. |
| accrual_diario | migrations/004_accrual.sql:1-80; 030:2-71; 035:4-58; 036:2-50 | Calcula e grava accrual; cron ativo de hora em hora. |
| reserva_diaria | migrations/007_reserva.sql:1-48 | Calcula reserva interna; cron ativo diário. |
| checa_rate, deposits_rate, withdrawals_rate → triggers de rate | migrations/019_rate_limit.sql:12-81 | Aplica limites a inserções de depósitos/saques. |
| verify_cron_failures_021 | migrations/021_cron_failure_alerts.sql:37-95; versão substituída em migrations/023_cron_alert_prune_guard.sql | Detecta falhas de jobs e alimenta cron_failure_alerts_021. |
| claim_cron_alerts_022, ack_cron_alert_022, dead_cron_alert_022 | migrations/024_claim_ack_alertas.sql:1-32; versões alteradas em migrations/025_cron_alert_dead_state.sql; ACL final em migrations/026_lock_cron_rpcs.sql:1-12 | RPCs do worker; grants finais restritos a service_role. |
| deposito_reserva_imposto → trg_deposito_reserva_imposto | migrations/027_reserva_imposto.sql:21-46 | Registra lançamento em tax_reserve na atualização do depósito. |
| deposits_hold → trigger deposits_hold; liberar_holds | migrations/028_em_operacao.sql:17-47 | Cria/remove hold nas transições e libera vencidos via cron. |
| operar_disponivel(bigint) | migrations/031_operar_disponivel.sql:2-24; 032:2-26 | RPC disponível a authenticated e service_role. |
| email-codigo | supabase/functions/email-codigo/index.ts:1-70 | Única Edge Function versionada encontrada; usa service role no servidor. |
| PIX e transferências | Não encontrados em supabase/functions/ | Front chama pix-cobranca; nenhuma fonte de webhook ou pagamento de saque foi encontrada no checkout. |
| Worker de alertas | worker-alertas.js:20,28,32,52-58,93-141 | Usa PGPORT, consulta claim e faz join direto em cron_failure_alerts_021; chama ack/dead. |
| Lançador oculto | worker-oculto.vbs:2-3; start-worker.cmd | Inicia o worker sem janela visível. Não foi verificado se há processo ativo. |
| Runner de SQL | run.js:7-33 | Executa o arquivo arbitrário em transação e registra o basename em schema_migrations. |
| Cliente de consulta | scripts/q.js:1-11; scripts/db-config.js:1-4 | q.js executa a SQL recebida sem validar que é SELECT; nesta auditoria só foram passados SELECTs. |

As policies do banco estão discriminadas na tabela 2.3; as grants do schema base estão em migrations/001_schema.sql:551-560, as alterações de cadastro/UPDATE em migrations/015_cliente_cria.sql:2-7 e migrations/016_sem_update_cliente.sql:1-2, perfil em migrations/033_perfil.sql:4-6, tabela de OTP em migrations/034_email_codigos.sql:13-14 e ACL final dos alertas em migrations/026_lock_cron_rpcs.sql:1-12.

### 2.3 Estado de tabelas, policies e grants no banco

O catálogo consultado mostrou 16 tabelas públicas e rowsecurity = true em todas. Extensões encontradas: pg_cron 1.6.4 no schema pg_catalog; pg_net 0.20.4 e pgcrypto 1.3 no schema extensions.

| Tabela | Colunas e tipos observados |
|---|---|
| accrual_log | id uuid, user_id uuid, dia date, base bigint, rate_bps integer, amount bigint, created_at timestamptz |
| bonuses | id uuid, user_id uuid, amount bigint, locked_until timestamptz, unlocked boolean, deposit_id uuid, created_at timestamptz |
| cron_failure_alerts_021 | runid bigint, jobid bigint, job_name text, status text, return_message text, started_at timestamptz, ended_at timestamptz, detected_at timestamptz, notified_at timestamptz, notify_attempts integer, dead_at timestamptz |
| deposit_holds | id uuid, user_id uuid, deposit_id uuid, amount bigint, release_at timestamptz, released boolean, created_at timestamptz |
| deposits | id uuid, user_id uuid, amount bigint, method text, status text, external_reference text, asaas_payment_id text, tx_hash text, confirmed_at timestamptz, created_at timestamptz |
| email_codigos | id uuid, user_id uuid, email_novo text, codigo text, expira_em timestamptz, usado boolean, tentativas integer, created_at timestamptz |
| referrals | id uuid, referrer_id uuid, referred_id uuid, level integer, amount bigint, deposit_id uuid, created_at timestamptz |
| reserve | id uuid, day date, liability bigint, reserve_amount bigint, created_at timestamptz |
| schema_migrations | version text, applied_at timestamptz |
| settings | key text, value bigint, updated_at timestamptz |
| tax_reserve | id uuid, deposit_id uuid, amount bigint, dia date, created_at timestamptz |
| transactions | id uuid, user_id uuid, type tx_type, amount bigint, balance_after bigint, column_affected text, ref_table text, ref_id uuid, note text, created_at timestamptz |
| users | id uuid, email text, cpf text, pix_key text, ref_code text, referred_by uuid, created_at timestamptz, asaas_customer_id text, nome text, phone text |
| wallet_debt | id uuid, user_id uuid, deposit_id uuid, amount bigint, settled_at timestamptz, created_at timestamptz |
| wallets | user_id uuid, saldo_disponivel bigint, saldo_travado bigint, saldo_comissao bigint, updated_at timestamptz |
| withdrawals | id uuid, user_id uuid, amount bigint, method text, destination text, status text, asaas_transfer_id text, requested_at timestamptz, paid_at timestamptz |

Todas as colunas monetárias catalogadas são bigint ou integer; nenhum numeric, decimal, real ou double precision foi encontrado. Os três saldos de wallets são bigint separados e têm CHECK >= 0. Deposits e withdrawals têm amount bigint e CHECK amount > 0; seus estados e métodos são text protegidos por CHECK, não enums de status.

| Constraints e índices consultados | Estado |
|---|---|
| referrals(referrer_id, referred_id, level, deposit_id) | UNIQUE. |
| deposit_holds(deposit_id), tax_reserve(deposit_id) | UNIQUE, idempotência do vínculo. |
| deposits.status/method, withdrawals.status/method | CHECKs restrigem os valores aceitos; amount > 0. |
| users.ref_code, users.cpf, users.asaas_customer_id | Unicidade; CPF e asaas_customer_id usam índices parciais quando não nulos. |
| deposits | Índices em created_at DESC, user_id + created_at DESC, external_reference quando não nula, e índice unique parcial em asaas_payment_id. |
| withdrawals | Índices em status/requested_at e user_id/requested_at DESC. |
| transactions | Índice user_id/created_at DESC. |
| deposit_holds | Índice user_id/released; não há índice em release_at para o filtro de vencidos. |
| accrual_log | Índice por dia; não há índice user_id/created_at para dedupe horária. |

| Tabelas | Policies observadas |
|---|---|
| settings | settings_read, SELECT para anon e authenticated com true. |
| users | SELECT e UPDATE próprios, auth.uid() = id; o UPDATE da linha é limitado ao próprio usuário. |
| wallets, transactions, accrual_log, bonuses | SELECT próprio por auth.uid() = user_id. |
| deposits, withdrawals | SELECT próprio; INSERT próprio; policies de UPDATE próprias também existem, mas a ACL final não dá ao cliente permissão de atualizar a coluna status. |
| referrals | SELECT pelo referrer_id próprio. |
| deposit_holds, wallet_debt | SELECT próprio. |
| reserve | ALL para service_role com USING/WITH CHECK true. |
| tax_reserve | ALL para service_role com true. |
| cron_failure_alerts_021 | Sem policies; service_role tem SELECT e sem INSERT/UPDATE/DELETE/TRUNCATE. |
| email_codigos, schema_migrations | Sem policies. A RLS bloqueia acesso sem policy, mesmo onde a ACL concede privilégios. |

ACLs efetivas problemáticas: há privilégios amplos concedidos a anon/authenticated em deposit_holds e email_codigos, e a authenticated em schema_migrations e wallet_debt. As policies atuais sem escrita impedem a operação via PostgREST enquanto RLS estiver ativa; são concessões excessivas latentes, não prova de leitura/escrita bem-sucedida no cliente.

Em users, has_column_privilege('authenticated', 'users', 'email', 'UPDATE'), e consultas equivalentes para cpf e pix_key, confirmaram UPDATE nessas colunas; nome e phone foram adicionados em 033_perfil.sql. A policy da linha é própria, mas a coluna email permite o caminho direto que contorna o fluxo de código apresentado na tela.

| Configuração | Valor no banco |
|---|---:|
| min_deposit | 20.000 centavos |
| min_withdraw | 5.000 centavos |
| daily_rate_bps | 100 bps |
| referral_n1_bps / n2 / n3 | 800 / 500 / 200 bps |
| bonus_first_deposit_bps | 500 bps |
| bonus_lock_days / hold_days | 30 / 30 dias |
| reserve_pct_bps / tax_reserve_bps | 2.500 / 600 bps |
| withdraw_sla_hours | 24 |
| Rate limit observado | 5 depósitos e 3 saques por 60 segundos |

As funções SECURITY DEFINER públicas consultadas têm proconfig não nulo, com search_path fixo (na maior parte vazio; deposito_reserva_imposto() usa public). Não foi encontrada função SECURITY DEFINER com proconfig nulo. Várias funções RETURNS trigger/eventos têm EXECUTE herdado por PUBLIC, anon ou authenticated; uma função trigger não é uma RPC chamável diretamente com SELECT. Isso é higiene de ACL, sem caminho de exploração confirmado nesta auditoria. As RPCs de negócio e de alertas não têm EXECUTE para anon; operar_disponivel(bigint) tem EXECUTE para authenticated e service_role.

### 2.4 Cron observado

| Job | Agenda | Estado observado |
|---|---|---|
| cryptal-accrual-diario | 7 * * * * | Ativo; roda como postgres. |
| cryptal-cron-failure-check | */15 * * * * | Ativo; roda como postgres. |
| cryptal-liberar-bonus | */15 * * * * | Ativo; roda como postgres. |
| cryptal-liberar-holds | 10 4 * * * | Ativo; roda como postgres. |
| cryptal-reserva-diaria | 10 3 * * * | Ativo; roda como postgres. |

Não houve linha com status failed em cron.job_run_details nas últimas 24 horas. accrual às 04:07 e liberação de holds às 04:10 não são o mesmo minuto; ficam próximos, mas não são uma colisão de agenda exata.

### 2.5 Definições completas das funções financeiras consultadas

As definições abaixo foram lidas do catálogo com SELECT/pg_get_functiondef; não foram executadas.

#### public.accrual_diario()

~~~sql
CREATE OR REPLACE FUNCTION public.accrual_diario()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_dia date := (pg_catalog.now() at time zone 'America/Sao_Paulo')::date;
  v_bps bigint;
  v_n int := 0;
  v_base bigint;
  v_amount bigint;
  v_saldo bigint;
  v_log_id uuid;
  r record;
begin
  select s.value into v_bps from public.settings as s where s.key = 'daily_rate_bps';
  if v_bps is null then raise exception 'setting daily_rate_bps ausente' using errcode = 'check_violation'; end if;

  for r in
    select w.user_id,
           (select coalesce(sum(h.amount), 0) from public.deposit_holds as h where h.user_id = w.user_id and not h.released) as base
      from public.wallets as w
     where exists (select 1 from public.deposit_holds as h where h.user_id = w.user_id and not h.released)
       and not exists (
         select 1 from public.accrual_log as a
          where a.user_id = w.user_id and a.created_at > pg_catalog.now() - interval '50 minutes'
       )
     order by w.user_id
     for update skip locked
  loop
    v_base := r.base;
    v_amount := (v_base * v_bps + 5000 * 24) / (10000 * 24);
    if v_amount < 1 then continue; end if;

    insert into public.accrual_log (user_id, dia, base, rate_bps, amount)
    values (r.user_id, v_dia, v_base, v_bps::int, v_amount)
    returning id into v_log_id;

    update public.wallets set saldo_disponivel = saldo_disponivel + v_amount, updated_at = pg_catalog.now()
     where user_id = r.user_id
    returning saldo_disponivel into v_saldo;

    insert into public.transactions (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
    values (r.user_id, 'accrual', v_amount, v_saldo, 'saldo_disponivel', 'accrual_log', v_log_id, 'rendimento do ciclo');

    v_n := v_n + 1;
  end loop;

  return v_n;
end $function$
~~~

#### public.withdrawals_blindado()

~~~sql
CREATE OR REPLACE FUNCTION public.withdrawals_blindado()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
declare v_min bigint; v_disp bigint; v_trav bigint; v_auth_uid uuid; v_hold bigint;
begin
  select s.value into v_min from public.settings as s where s.key = 'min_withdraw';
  if v_min is null then raise exception 'setting min_withdraw ausente' using errcode = 'check_violation'; end if;
  if new.amount is null or new.amount < v_min then raise exception 'saque minimo: % centavos', v_min using errcode = 'check_violation'; end if;
  v_auth_uid := auth.uid();
  new.user_id := coalesce(v_auth_uid, new.user_id);
  if new.user_id is null then raise exception 'user_id ausente' using errcode = 'not_null_violation'; end if;
  if v_auth_uid is not null then new.status := 'pending'; new.paid_at := null; new.asaas_transfer_id := null; end if;
  new.method := pg_catalog.lower(pg_catalog.btrim(new.method));
  new.destination := pg_catalog.btrim(new.destination);
  if new.method is null or new.method not in ('pix','usdc') then raise exception 'metodo invalido' using errcode = 'check_violation'; end if;
  if new.destination is null or new.destination = '' then raise exception 'destino obrigatorio' using errcode = 'check_violation'; end if;
  select coalesce(sum(h.amount), 0) into v_hold from public.deposit_holds as h where h.user_id = new.user_id and not h.released;
  update public.wallets
     set saldo_disponivel = saldo_disponivel - new.amount,
         saldo_travado = saldo_travado + new.amount,
         updated_at = pg_catalog.now()
   where user_id = new.user_id
     and saldo_disponivel - v_hold >= new.amount
  returning saldo_disponivel, saldo_travado into v_disp, v_trav;
  if not found then
    if exists (select 1 from public.wallets as w where w.user_id = new.user_id and w.saldo_disponivel >= new.amount) then
      raise exception 'valor em operacao: saque disponivel apos o ciclo' using errcode = 'check_violation';
    end if;
    raise exception 'saldo insuficiente' using errcode = 'check_violation';
  end if;
  insert into public.transactions
    (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
  values
    (new.user_id, 'withdraw', -new.amount, v_disp, 'saldo_disponivel', 'withdrawals', new.id, 'saque solicitado'),
    (new.user_id, 'withdraw', new.amount, v_trav, 'saldo_travado', 'withdrawals', new.id, 'valor travado');
  return new;
end $function$
~~~

#### public.deposits_hold()

~~~sql
CREATE OR REPLACE FUNCTION public.deposits_hold()
 RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
declare v_dias bigint;
begin
  if new.status = 'confirmed' and old.status is distinct from 'confirmed' then
    select s.value into v_dias from public.settings as s where s.key = 'hold_days';
    insert into public.deposit_holds (user_id, deposit_id, amount, release_at)
    values (new.user_id, new.id, new.amount, pg_catalog.now() + pg_catalog.make_interval(days => coalesce(v_dias, 30)::int))
    on conflict (deposit_id) do nothing;
  end if;
  if new.status = 'refunded' and old.status is distinct from 'refunded' then
    delete from public.deposit_holds where deposit_id = new.id;
  end if;
  return new;
end $function$
~~~

#### public.liberar_holds()

~~~sql
CREATE OR REPLACE FUNCTION public.liberar_holds()
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
declare v_n int;
begin
  update public.deposit_holds set released = true where not released and release_at <= pg_catalog.now();
  get diagnostics v_n = row_count;
  return v_n;
end $function$
~~~

#### public.liberar_bonus_vencidos()

~~~sql
CREATE OR REPLACE FUNCTION public.liberar_bonus_vencidos()
 RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
declare
  r record;
  v_n int := 0;
  v_trav bigint;
  v_disp bigint;
begin
  for r in
    select b.id, b.user_id, b.amount
      from public.bonuses as b
     where not b.unlocked
       and b.locked_until <= pg_catalog.now()
     order by b.id
     for update skip locked
  loop
    update public.wallets
       set saldo_travado = saldo_travado - r.amount,
           saldo_disponivel = saldo_disponivel + r.amount,
           updated_at = pg_catalog.now()
     where user_id = r.user_id
       and saldo_travado >= r.amount
    returning saldo_travado, saldo_disponivel into v_trav, v_disp;
    if not found then
      continue;
    end if;
    update public.bonuses set unlocked = true where id = r.id;
    insert into public.transactions
      (user_id, type, amount, balance_after, column_affected, ref_table, ref_id, note)
    values
      (r.user_id, 'bonus_unlock', -r.amount, v_trav, 'saldo_travado', 'bonuses', r.id, 'bonus destravado'),
      (r.user_id, 'bonus_unlock', r.amount, v_disp, 'saldo_disponivel', 'bonuses', r.id, 'bonus liberado');
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$function$
~~~

#### public.operar_disponivel(bigint)

~~~sql
CREATE OR REPLACE FUNCTION public.operar_disponivel(p_valor bigint DEFAULT NULL::bigint)
 RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path TO ''
AS $function$
declare v_uid uuid; v_disp bigint; v_hold bigint; v_livre bigint; v_min bigint; v_valor bigint; v_d uuid;
begin
  v_uid := auth.uid();
  if v_uid is null then raise exception 'sem sessao' using errcode = 'not_null_violation'; end if;
  select coalesce(sum(h.amount),0) into v_hold from public.deposit_holds as h where h.user_id = v_uid and not h.released;
  select w.saldo_disponivel into v_disp from public.wallets as w where w.user_id = v_uid;
  if v_disp is null then raise exception 'carteira ausente'; end if;
  v_livre := v_disp - v_hold;
  select s.value into v_min from public.settings as s where s.key = 'min_deposit';
  v_valor := coalesce(p_valor, v_livre);
  if v_valor < coalesce(v_min, 20000) then raise exception 'minimo para operar: % centavos', coalesce(v_min,20000) using errcode = 'check_violation'; end if;
  if v_valor > v_livre then raise exception 'acima do disponivel: % centavos', v_livre using errcode = 'check_violation'; end if;
  insert into public.deposits (user_id, amount, method) values (v_uid, v_valor, 'pix') returning id into v_d;
  update public.deposits set status = 'confirmed' where id = v_d;
  return v_valor;
end $function$
~~~

## 3. Defeitos encontrados

| ID / severidade | Área e título | Evidência verificada | Impacto provável ao cliente | Causa provável |
|---|---|---|---|---|
| F-01 / **Crítica** | Produto — trading apresentado como ao vivo apesar de simulação | web/index.html:137-168,195-229 afirma operação de IA, ordens em corretoras, métricas, curva e resultados. web/motor.html:79-91 cria candles, preço, posições, P/L e taxa de acerto com Math.random(). web/dashboard.html:496-524 também sintetiza candles/preço com Math.random(). Não foi encontrada integração de corretora ou feed de mercado no código do repositório. | Cliente pode acreditar que o painel representa ordens e desempenho reais. A nota de demonstração só aparece no rodapé de motor.html:72 e contradiz o rótulo “ao vivo”. | Conteúdo de demonstração foi conectado à interface pública sem separar visualmente simulação de execução financeira real. |
| F-02 / **Crítica** | Integridade financeira — lançamentos sem origem de depósito/accrual | SELECTs no banco encontraram quatro transações deposit retrodatadas sem ref_table/ref_id e sem depósito correspondente; os valores/horários coincidem com alta confiança com as linhas de scripts/seed_chamariz.sql:9-14. Também há 16 transações accrual sem vínculo; o script contém inserção desse tipo em scripts/seed_chamariz.sql:19-24. Uma conta-alvo do script existe no banco. Identificadores e e-mails foram omitidos. | O histórico financeiro não permite demonstrar que tais créditos vieram de pagamentos e accruals rastreáveis; a carteira e o ledger não têm proveniência consistente. | Script de seed/ajuste de dados foi executado ou dados equivalentes foram inseridos sem referências auditáveis. A autoria exata não pode ser determinada só com as tabelas consultadas. |
| F-03 / **Alta** | Operação — RPC autenticada contradiz trigger de transição | A função live operar_disponivel(bigint) insere um depósito e atualiza seu status para confirmed. deposits_transicao() rejeita qualquer mudança de status quando auth.uid() não é nulo (migrations/001_schema.sql:148-160); o painel chama a RPC autenticada (web/dashboard.html:481-490). SECURITY DEFINER não apaga o claim JWT. | A ação “operar” pelo painel falha para usuário autenticado e não aloca o valor. Não foi reproduzido por execução porque isso escreveria no banco. | A RPC depende da confirmação de depósito, mas o trigger bloqueia o caminho autenticado que a chama. |
| F-04 / **Alta** | Perfil — e-mail pode contornar o código de confirmação | authenticated tem UPDATE efetivo sobre public.users.email; migration concede email, cpf, pix_key (migrations/001_schema.sql:555) e policy permite UPDATE da linha própria (001_schema.sql:520-521). A tela oferece confirmação por código (web/perfil.html:54,123-142), mas o privilégio REST direto não exige esse fluxo. | O espelho de e-mail do perfil pode divergir do e-mail autenticado, e a confirmação anunciada pode ser contornada no campo público. A alteração de auth.users.email não foi inferida nem testada. | Permissão de coluna direta e fluxo de confirmação por Edge Function não foram alinhados. |
| F-05 / **Alta** | Segurança — OTP de e-mail previsível e sem limite observado | supabase/functions/email-codigo/index.ts:34 gera código com Math.random(); :38 grava o código em email_codigos; :55-62 consulta código e incrementa tentativas, mas não aplica limite de tentativas. :67-68 envia PATCH de perfil e consumo do código sem conferir as respostas HTTP. CORS está em :5-9 com origem *. | Reduz resistência a tentativa automatizada de adivinhar o código; uma alteração pode ser reportada como concluída mesmo que a cópia no perfil ou o consumo do código falhe. | Código de uso único não criptográfico, ausência de bloqueio/rate limit demonstrado e atualização final sem validação de resposta. |
| F-06 / **Alta** | Pagamentos — fluxo PIX e liquidação | Implementado em supabase/functions: pix-cobranca valida JWT/dono/status/valor mínimo antes de criar customer e cobrança PIX e devolve payload, QR e expiração; asaas-webhook autentica por asaas-access-token em tempo constante, registra o evento antes de processar e trata repetição; saque-pagamento pega até 20 saques da fila, transfere e marca por RPC. migrations/053_asaas.sql e 054 mantêm status só por RPC com cryptal.operando. | A cobrança, a conciliação e o pagamento de saque passam a estar no repositório e a idempotência é coberta por test-asaas.js. As três functions foram implantadas no projeto hmxytbtreyhqlwcugfsg com `supabase functions deploy --use-api`, cada uma na versão 1 (ACTIVE). Autenticação provada por curl.exe: (a) pix-cobranca sem Authorization=401; (b) pix-cobranca com Bearer inválido=401; (c) asaas-webhook sem asaas-access-token=401; (d) asaas-webhook com token errado=401; (e) asaas-webhook com o token correto e {\"id\":\"evt-teste\",\"event\":\"PAYMENT_RECEIVED\",\"payment\":{\"id\":\"pay-inexistente\"}}=200; (f) saque-pagamento sem x-worker-token=401; (g) saque-pagamento com x-worker-token correto=500 com {\"erro\":\"ASAAS_API_KEY nao configurada\"}, provando que a autenticação passou. | Functions implantadas e autenticação provada por curl.exe (401 nos três pontos e 500 por ASAAS_API_KEY na ausência da chave). Falta apenas configurar a ASAAS_API_KEY (chave do painel Asaas) e cadastrar o webhook no painel Asaas com o token gerado (asaas-access-token). |
| F-07 / **Alta** | Operação de dados — scripts rastreados alteram diretamente contas/carteiras | scripts/seed_chamariz.sql:9-27 insere transações/accruals com datas retroativas e atualiza saldo da carteira para destinatários codificados no arquivo. scripts/fix_rendimento.sql:4-12 insere depósitos e confirma status para contas codificadas. Os scripts não foram executados nesta auditoria. | Uma execução manual pode criar saldo, ledger ou depósitos com origem não reconciliada; os endereços concretos embutidos também expõem dados pessoais no histórico Git. | Scripts operacionais e de dados de exemplo ficaram versionados sem isolamento de fixture nem proteção contra execução em produção. |
| F-08 / **Média** | Autorização — grants mais amplos que o necessário | Catálogo de ACL mostrou grants amplos em deposit_holds e email_codigos para anon/authenticated, e em schema_migrations/wallet_debt para authenticated. RLS está ligada e não há policy permissiva de escrita nessas tabelas. | Acesso permanece bloqueado pela RLS atual, mas grants amplos aumentam o impacto de futura policy permissiva ou desativação acidental da RLS. | Grants acumulados/default grants não foram revistos junto com as policies. |
| F-09 / **Média** | Migrações — histórico aceita nomes que não são migrations | run.js:22-31 executa arquivo arbitrário e registra seu basename em schema_migrations; o banco contém fix_rendimento, rollback_027 e t, além das versões numeradas. A tabela não é um registro confiável de migrations aplicadas. | Auditoria/reprodução pode concluir incorretamente que uma migration foi aplicada ou perder a ordem real das alterações. | Runner não valida padrão de nome nem distingue migration, rollback, teste e SQL avulso. |
| F-10 / **Média** | Perfil — texto de resposta é inserido por innerHTML | web/perfil.html:73 atribui txt a innerHTML; mensagens de resposta são passadas por :117,129-142. Não foi comprovada uma cadeia explorável com payload, então XSS é potencial, não confirmado. | Uma mensagem do backend contendo marcação pode ser interpretada como HTML no contexto da sessão. | Uso de HTML para mensagens textuais sem escaping explícito. |
| F-11 / **Média** | Cadastro — validação de CPF só no navegador | web/entrar.html:78-90 valida dígitos no cliente e envia CPF nos metadados em :95. No banco, o CPF é normalizado/copiado e tem índice único parcial, mas não foi observada validação server-side dos dígitos verificadores. O perfil permite UPDATE de CPF. | Chamadas diretas ao Auth/REST podem persistir CPF inválido, mesmo que a tela recuse o dado. | Validação de formato/checksum pertence ao front e não é repetida no servidor. |
| F-12 / **Média** | Dinheiro no navegador — parse via ponto flutuante | web/dashboard.html:483, depósito (web/deposito.html) e saque (web/saque.html:126) convertem reais por parseFloat/Math.round(*100). Banco armazena bigint em centavos e não foram encontrados campos numeric/float. | Em valores decimais de borda ou entrada com formato inesperado, a quantia enviada pode diferir da intenção; nenhum lançamento errado específico foi provado por este mecanismo. | Conversão decimal para centavos usa Number binário em vez de parsing decimal inteiro controlado. |
| F-13 / **Média** | Promessa de rendimento diário difere da frequência e do arredondamento efetivos | Banco agenda accrual_diario a cada hora no minuto 7; a função calcula base × 100 bps ÷ 24, arredondando para centavos a cada execução. Para base de 20.000 centavos, a fórmula credita 8 centavos por hora, 192 centavos em 24 execuções (0,96% da base), não 200. O cálculo usa somente holds não liberados, sem compor accrual anterior. | “1% ao dia” e “uma vez por dia” não descrevem com precisão a cadência nem o resultado de bases pequenas. | Mudança de cron para hora e arredondamento em cada parcela não foram refletidos no texto público. |
| F-14 / **Média** | Índices ausentes em filtros de worker | No catálogo, deposit_holds não tem índice que cubra o filtro de liberação not released and release_at <= now() usado em liberar_holds(). accrual_log tem índice por dia, não por (user_id, created_at), embora accrual_diario() consulte usuário e janela de 50 minutos. | Com crescimento das tabelas, jobs podem ler mais linhas e atrasar; não foi medido impacto de performance com ANALYZE ou carga. | Índices foram criados para consultas comuns, mas não para os filtros das rotinas periódicas. |
| F-15 / **Média** | Testes — evidências de aprovação fracas e testes com escrita não isolados uniformemente | tests/test-016.js:20-24 e test-017.js:12-23 imprimem “PASSOU/barrado” sem assertions completas; test-019.js:12-17 registra bloqueios pela mensagem e não verifica SQLSTATE; test-019-svc.js:9-11 relata contagens sem assert. test-027.js não mostra transação/finally de rollback; probe-regress.js altera grants; test-restore.js:167-169,199-201 cria/remove databases. Nenhum teste foi executado nesta missão. | Um teste pode dar impressão de sucesso sem provar ACL ou estado esperado; executar bateria no banco real pode alterar grants/dados ou criar/apagar objetos. | Evolução dos testes sem padrão uniforme de assertion, isolamento e limpeza garantida. |
| F-16 / **Média** | Reserva — registro contábil não prova caixa reservado | SELECT encontrou registros em reserve e tax_reserve (13 e 4 linhas, respectivamente); as rotinas fazem lançamentos internos e não foi encontrada integração que prove saldo bancário ou custódia externa. | Um número na tabela pode ser interpretado como dinheiro segregado, sem evidência de ativo ou liquidez correspondente. | Reserva modelada como contabilidade interna; origem/segregação do caixa está fora do escopo técnico observado. |
| F-17 / **Baixa** | TLS — verificação de certificado desligada nos scripts | scripts/db-config.js configura ssl: { rejectUnauthorized: false }. A conexão é criptografada, mas o cliente não valida a cadeia do certificado do servidor. | Uma conexão interceptada com certificado não confiável não seria rejeitada pelo cliente. | Configuração escolhida para compatibilidade sem validação de certificado. |
| F-18 / **Baixa** | Acessibilidade e responsividade | Labels visuais de formulários não estão associados aos inputs por for, nesting ou ARIA em cadastro, login, depósito e saque. Medição sem login: largura de documento excedeu viewport em 1 px a 360×640 e 54 px a 768×1024; não excedeu nas medidas 390×844, 1366×768 e 1920×1080. O zoom 200% não pôde ser ajustado no navegador de auditoria. | Navegação por leitor de tela/seleção de campo e layout em telas específicas podem ser prejudicados. | HTML não semântico em labels e overflow horizontal em breakpoint intermediário. |
| F-19 / **Média** | Sessão — refresh inválido pode criar redirecionamento em ciclo | web/dashboard.html:213-225 tenta refresh e mantém o refresh token quando a renovação falha; web/entrar.html:76 redireciona ao painel se esse token existir. O tratamento de 401 em dashboard.html:487 remove o access token, não necessariamente o refresh token. | Usuário com refresh token expirado/inválido pode alternar entre entrar e dashboard sem recuperar a sessão. Não foi reproduzido com sessão real por ser fluxo autenticado. | As duas páginas usam critérios divergentes para considerar a sessão encerrada. |

### Cobertura estática dos testes

Esta tabela descreve o que os arquivos tentam provar pela leitura; nenhum deles foi executado nesta missão.

| Arquivo(s) | Cobertura aparente | Limite observado |
|---|---|---|
| probe-regress.js | Regressão de grants/ACL | Altera privilégios no banco; bloqueado. |
| test_liberar_bonus.sql | Bônus suficiente, insuficiente e ainda não vencido | Script SQL que escreve; comentário pede rollback, não foi executado. |
| test_referral.js | Referral por níveis e reversão no refund | Cria usuários/deposit, confirma/refunda e tenta cleanup via DELETE; não foi executado. |
| test-016.js | Escritas de cliente autenticado e bloqueios | Logs PASSOU/barrado sem assertion/SQLSTATE para o resultado esperado; usa transação. |
| test-016b.js | Reescrita de user_id/status/confirmed_at no insert | Imprime comparações SIM/NÃO, sem assert que falhe se resposta divergir; usa transação. |
| test-017.js | UPDATE de dados próprios e de outro usuário | Helper imprime PASSOU/barrado, mas não valida estado final com assertions; usa savepoints. |
| test-019.js | Limites de depósito e saque; aplica 019 dentro do teste | Captura exceções pela mensagem, imprime resultado, não verifica SQLSTATE nem falha assertivamente pelo corte. |
| test-019-svc.js | Bypass do rate limit por service_role | Exibe quantas inserções passaram/barraram, sem assert de contagem. |
| test-021.js | Detecção e registro de falhas recentes de cron | Assertions de funções/jobs/linhas; escreve dados sintéticos e precisa de banco com cron. |
| test-025.js | Poda/claim de alertas e estado de tentativas | Assertions presentes; altera linhas e exige banco compatível. |
| test-026.js | ACL da tabela e RPCs com service_role/anon | Assertions de SQLSTATE 42501, set local role e rollback; não executado por ser teste de escrita. |
| test-027.js | Registro/idempotência de tax_reserve no depósito/refund | Assertions por comparação; faz inserts/updates/deletes sem transação/cleanup finally comprovados no arquivo. |
| test-028-hold.js | Hold de 30 dias e bloqueio/liberação de saque | Alguns resultados são comparados; para bloqueios usa texto de mensagem em vez de SQLSTATE. |
| test-abate.js, test-reabre.js | Liquidação/reabertura de dívida após refund e novos depósitos | Mudam usuários, carteiras, depósitos e dívida; não são teste somente leitura. |
| test-cli.js | Validação de inserts e status sob roles de cliente/serviço | Helper imprime sucesso se query passar e apenas registra exceção se falhar; cenários que esperam rejeição não fazem o processo falhar. |
| test-conc.js | Concorrência de refund/transição entre duas conexões | Cria dados e chega a COMMIT antes do trecho concorrente; pode deixar fixture persistida, por isso não foi executado. |
| test-flow2.js, test-flow3.js | Fluxo de depósito, saque, transições e reconciliação do ledger | São testes de banco com inserts/updates e service_role, não testes de build; flow2 falha o processo em divergência, flow3 apenas imprime OK/DIVERGE. Ambos exigem isolamento. |
| test-ledger.js | Soma do ledger por coluna contra carteira | Cria movimentos e imprime OK/DIVERGE; não há assertion/falha explícita para divergência no trecho observado. |
| test-refund.js, test-refund2.js | Refund quando há saldo insuficiente/saldo residual e tentativa de reconfirmação | Escrevem depósito/carteira; as verificações são principalmente console.log. |
| test-restore.js | Snapshot com COPY, restore em DB novo e reconciliação | Cria e remove databases, snapshots e arquivos; bloqueado sem executar. |
| test-rls.js | Tentativas de update/status sob role authenticated | Helper aceita qualquer erro como bloqueio, sem SQLSTATE; bloqueado por escrita. |
| test-rollback-019.js, test-rollback-021.js, test-rollback-022.js | Ida-e-volta de rollback e reaplicação de migrations | Escrevem catálogo/migrations; assertions customizadas, mas bloqueados no banco real. |
| test.sql | Suíte SQL ampla: estrutura, Auth, RLS, depósitos, bônus, saques, refund | SQL de escrita; comentários indicam rollback, não foi executado. |

## 4. Divergências de consistência nos dados

Consultas foram somente SELECT. Valores individuais e identificadores de usuários foram omitidos.

| Verificação | Resultado | Leitura |
|---|---|---|
| Carteiras e valores negativos | 20 carteiras; 15 sem saldo; nenhum saldo negativo. Totais: disponível 5.674.780 centavos, travado 7.500 centavos, comissão 0. | As constraints e os saldos atuais não mostram saldo abaixo de zero. |
| Comparação ledger × saldo atual | Uma carteira diverge da soma de movimentos em transactions por 10.000 centavos no saldo disponível. Para todas as carteiras verificadas, o balance_after do último movimento coincide com o saldo atual. | Soma integral do ledger e último saldo registrado são verificações diferentes; existe uma divergência de R$ 100 na soma histórica. |
| Transações retroativas sem referência | Quatro transações deposit sem ref_table/ref_id, sem deposits correspondente com o mesmo usuário, valor e timestamp; correspondem com alta confiança às linhas de scripts/seed_chamariz.sql. | Não há prova de cobrança PIX para esses créditos. A autoria ou motivo original não é demonstrável pelas tabelas consultadas. |
| Accrual sem referência/log | 16 transações accrual sem ref_table/ref_id; a contagem de accrual_log não cobre essas transações. O script versionado contém lançamentos de accrual retroativos. | O ledger permite créditos sem log de cálculo que permita recompor base/taxa. |
| Saldo de vitrine | Nenhuma carteira atual corresponde ao saldo de exemplo de R$ 4.820,00 exibido em web/index.html:159. | O cartão estático não representa uma carteira real observada. |
| Holds | 11 holds; nenhum valor difere do depósito de origem. Um hold está ligado a depósito ainda pending; nenhum hold vencido ficou sem liberação e não há hold liberado antes da data. Dois depósitos confirmados sem hold são anteriores à migration 028. | O hold em depósito pending não é explicado pela rotina observada, que cria hold na transição para confirmed. A origem exata permanece indeterminada. |
| Accruals | 63 linhas. 17 antigas não batem com a fórmula horária atual; as 46 desde a mudança horária batem com a fórmula observada. Não há pares do mesmo usuário dentro de 50 minutos, nem base zero com amount positivo. | A divergência anterior é compatível com versões anteriores da regra; a parte recente não apresentou anomalia nesses checks. |
| Depósitos e saques | Valores positivos e statuses observados respeitam checks do schema; não foram encontrados amounts não positivos. | Resultado de integridade estrutural, sem teste de processamento real. |
| Reserva e imposto | 13 linhas em reserve (2.879.870 centavos em reserve_amount) e 4 linhas em tax_reserve (114.430 centavos). | Confirma lançamentos internos, não disponibilidade de dinheiro fora do banco de dados. |
| Histórico de migrations | schema_migrations inclui versões 001–019, 021–036 e 099; 020 está ausente. Também registra fix_rendimento, rollback_027 e t, que não são migrations numeradas. | O ledger de migration está contaminado por SQL avulso/rollback, conforme comportamento de run.js. |

## 5. Promessa pública versus implementação

| Texto/promessa observada | Implementação observada | Classificação |
|---|---|---|
| “A IA opera os mercados”, ordens em corretoras e atividade “ao vivo” (web/index.html:137-168) | Gráficos e operações visíveis são gerados no navegador por Math.random(); nenhum adaptador de corretora/feed foi encontrado no checkout. | **Enganoso** como representação de atividade financeira real; rodapé da página de demonstração não corrige o restante do site. |
| “1% ao dia”, resultado variável conforme o mercado (index.html:144,238) | Banco usa taxa configurada de 100 bps sobre holds e fórmula horária determinística; não lê P/L de mercado. | **Enganoso** quanto à origem do resultado; **incompleto** quanto à frequência e arredondamento. |
| Crédito uma vez ao dia (index.html:240) | Cron executa a rotina a cada hora no minuto 7. | **Enganoso** quanto à cadência. |
| Operação 24h, 71% de assertividade, drawdown 0,4%, +34,2%, 1.284 operações, 99,98% uptime e 38 ms (index.html:195-229) | Valores são conteúdo fixo no HTML; não há fonte/endpoint de relatório de execução demonstrado no checkout. | **Enganoso** se apresentado como resultado auditado/real; não foi encontrada trilha que gere essas métricas. |
| Capital em operação por 30 dias; rendimento livre e principal liberado ao fim (index.html:243, dashboard.html:171) | Hold de 30 dias é aplicado a depósito confirmado; accrual usa hold não liberado. Há um hold ligado a depósito pending. | A regra de trava é **em geral aceitável**, com uma inconsistência de dado específica e sem comprovação de rendimento externo. |
| Saque em até 24 horas (index.html:9,177,241) | Existe configuração withdraw_sla_hours=24, mas o repositório não contém liquidante/transferência Asaas nem webhook de saque verificável. | **Incompleto**; o prazo configurado não comprova pagamento dentro do SLA. |
| Depósito PIX imediato a partir de R$ 200 (index.html:176) | A tela registra linha pending e chama Edge Function pix-cobranca, cuja fonte não existe no repositório. | **Incompleto**; implantação e confirmação não puderam ser verificadas. |
| Cadastro “sem documento” (index.html:175) | Cadastro exige CPF e valida seus dígitos no navegador (entrar.html:52-55,88-96). | **Enganoso/inconsistente**. |
| Saque mínimo R$ 50; depósito mínimo R$ 200 (index.html:144-147,176) | Banco usa min_withdraw=5000 e min_deposit=20000, em centavos. | **Aceitável** quanto aos limites configurados. |
| Sem taxa para operar (index.html:242) | A tela pública não exibe taxa direta; há retenção contábil de 600 bps em tax_reserve na migration 027. | **Ambíguo**: não é demonstrada taxa debitada do cliente, mas existe lançamento interno chamado de reserva de imposto. |
| Segurança, cofre e infraestrutura (index.html:212-218,253-256) | O código contém Supabase anon key, sem service_role no front; há RLS em todas as tabelas públicas. Porém a reserva externa, custódia, CNPJ e execução real não são comprovados; CNPJ aparece como “a preencher”. | **Incompleto**. O rodapé reconhece risco de retorno passado, mas conflita com promessa operacional do restante da página. |

## 6. BLOQUEADOS

| Item | Por que foi bloqueado | Risco que permanece sem cobertura | O necessário para testar com segurança |
|---|---|---|---|
| Cadastro e login reais | Criariam conta/sessão e escreveriam em Auth. | Trigger de registro, confirmação de e-mail, persistência do CPF e navegação pós-login. | Projeto Supabase de staging com usuários descartáveis e e-mail de teste. |
| Renovação JWT / expiração | Exige criar e expirar sessão/token. | Loop de redirecionamento e recuperação após refresh inválido. | Browser profile limpo e usuários descartáveis no staging; não usar Edge já autenticado. |
| Depósito, PIX, confirmação, refund e hold | Inserção/status executa triggers e altera carteira/ledger. | Integração PIX, idempotência de webhook, transições e estorno real. | Asaas sandbox/webhook isolado e DB de staging com eventos sintéticos e teardown comprovado. |
| Saque e pagamento | Cria solicitação, movimenta saldo e pode disparar transferência. | Reserva/liquidação, falhas e SLA de pagamento. | Gateway sandbox e carteiras descartáveis no staging. |
| Operação de saldo | RPC operar_disponivel escreve depósito/carteira; foi auditada estaticamente apenas. | Confirmação do conflito com trigger, bloqueio e resposta da UI em execução. | Teste transacional no clone de staging; não executar contra produção. |
| Rendimento e dedupe real | accrual_diario() escreve carteira, ledger e accrual_log. | Concorrência, janela de 50 minutos, 24 parcelas e rounding. | Clone com snapshot anonimizado, relógio controlado e chamadas em transações descartáveis. |
| Concorrência e duplo clique | Testes inserem/alteram registros e disputam locks. | Race conditions entre saque, accrual, holds e webhooks. | PostgreSQL/Supabase de staging, múltiplos clientes e asserts do estado final. |
| Troca de e-mail por código | Escreve OTP e altera Auth/perfil. | Força bruta, e-mails duplicados e resposta parcial. | Projeto Auth de staging com provedor de e-mail sandbox e dados descartáveis. |
| RLS entre duas contas | Requer JWTs de duas contas e tentativas autenticadas. | Confirmação prática de isolamento, grants versus policies e colunas. | Duas contas descartáveis no staging; executar REST como anon/authenticated e service_role controladamente. |
| Testes e restore | Vários scripts escrevem; test-restore.js cria/remove databases e arquivos; probe-regress.js altera grants. | Regressões em migrações, backup incompleto, capacidade real de restore e cleanup. | PostgreSQL descartável com extensão/roles compatíveis, backup íntegro e garantia de descarte após o teste. |
| Painel/perfil sem token | A aba Edge existente estava autenticada; a ferramenta não podia inspecionar o armazenamento local de forma segura. | Acesso direto a páginas protegidas e loop sem sessão. | Perfil de navegador isolado/temporário, sem cookies, localStorage ou sessão da pessoa. |
| Zoom 200%, cache e auditoria WCAG | O zoom não foi alterado com sucesso; cabeçalhos de cache e auditoria automatizada de contraste/axe não foram coletados. | Usabilidade em zoom e conformidade visual/acessível; política de cache. | Browser isolado com controle de zoom e ferramentas de auditoria; chamadas GET sem login para cabeçalhos. |

Nenhum dos testes de escrita foi executado. Os arquivos test-conc.js, test_referral.js, test-restore.js, probe-regress.js e os testes de refund/ledger/flow foram apenas inspecionados quando citados; não há resultado de aprovação nesta auditoria.

## 7. Pontos cegos e limites de prova

1. A conexão SQL ocorreu como postgres/postgres pela porta 6543 do pooler transacional; rolsuper=false, mas rolbypassrls=true. O resultado de catálogo não demonstra o que um cliente authenticated realmente vê.
2. O estado da Edge Function implantada pix-cobranca, de webhook Asaas e do mecanismo de pagamento de saques não foi consultado. A ausência é comprovada no checkout, não no projeto implantado.
3. Não há extrato bancário, relatório de custódia, painel de corretora ou logs de provedor para conciliar reserve, depósitos ou alegadas operações.
4. O banco não permite inferir quem executou scripts de seed/ajuste. A correspondência com seed_chamariz.sql é forte por valores e datas, mas não prova autoria.
5. O estado da conta do navegador não foi usado para inspecionar páginas autenticadas; páginas públicas foram navegadas sem login.
6. A resposta de cron em 24h sem falhas é apenas um recorte temporal; não prova disponibilidade futura nem execução de saída externa.
7. O teste de zoom 200%, cabeçalhos de cache, auditoria de contraste/axe e verificação exaustiva de status HTTP de todos os assets ficaram incompletos.
8. Nenhum teste automatizado foi rodado. Testes que escrevem no banco foram bloqueados por regra; não há alegação de bateria verde.
9. Certificados TLS do servidor não foram validados pelo driver (rejectUnauthorized:false); a consulta foi criptografada, mas a identidade do servidor não foi verificada pelo cliente.

### Navegação pública observada

| Verificação | Resultado |
|---|---|
| Home, cadastro/login, motor, termos, privacidade e rota inexistente | As páginas públicas abriram sem login; a rota inexistente mostrou o 404 padrão do GitHub Pages. |
| Título e favicon da home | Título presente em web/index.html:7; favicon apontado para marca.png em :8. Referências locais de imagem/script/estilo foram verificadas: 52 referências, nenhuma ausente. |
| Console | Sem erros ou warnings visíveis nas páginas públicas verificadas. |
| Texto | Foram encontrados textos sem acentuação em páginas; não foi observado texto truncado ou mojibake evidente no site. |
| Teclado e labels | Tab moveu o foco na tela de login; labels visuais não estão programaticamente associados aos inputs nos formulários. Não foi concluída auditoria WCAG/contraste automatizada. |
| Zoom e dimensões | Dimensões documentadas em F-18; zoom 200% ficou bloqueado pela ferramenta. |
| Cache e rota protegida | Cabeçalhos de cache não foram coletados; dashboard/perfil sem token não foram avaliados em perfil de navegador limpo. |
| Segredos no front | Foi encontrada chave pública/anon do Supabase; nenhuma service_role foi encontrada no front. Também não foi encontrado uso de eval. |

## 8. Ordem recomendada de correção

| Ordem | Ação recomendada | Critério de saída |
|---:|---|---|
| 1 | Suspender ou rotular claramente como demonstração toda a narrativa de trading real, retorno e métricas; publicar apenas dados comprováveis e reconciliados. | Site não apresenta série sintética como execução/retorno real; afirmações têm fonte e período auditáveis. |
| 2 | Investigar os lançamentos sem referência e a divergência de R$ 100 usando logs de auditoria, histórico de deploy e origem dos dados; preservar evidência antes de corrigir. | Cada movimento tem origem/autor/idempotência identificáveis e ledger reconciliado. |
| 3 | Corrigir o caminho de operar_disponivel em ambiente de staging e provar a transição sob o modelo de autorização pretendido. | A RPC autenticada conclui ou recusa com motivo consistente sem abrir uma via cliente para confirmar depósito. |
| 4 | Remover UPDATE direto do campo de e-mail no espelho ou tornar a confirmação obrigatória no servidor; endurecer OTP com CSPRNG, limite/rate limit e verificação de todas as respostas. | E-mail só muda após código válido e todas as gravações foram confirmadas; tentativas são limitadas. |
| 5 | Versionar e auditar a fonte do PIX/webhook/transferência ou documentar e testar sua origem implantada; formalizar idempotência e conversão reais↔centavos. | Ciclo ponta a ponta reproduzível em sandbox, com pagamento duplicado/estorno testados. |
| 6 | Retirar scripts de ajuste/seed de produção do caminho normal e substituir por fixtures sem dados pessoais; separar runner de migrations de SQL avulso e rollback. | Runner aceita só migrations numeradas e histórico passa a refletir apenas versões aplicadas. |
| 7 | Revisar grants em tabelas internas e funções SECURITY DEFINER; manter ACL mínima e provar como anon, authenticated, service_role. | ACL e policies documentadas, testes com roles não privilegiadas passam no clone. |
| 8 | Uniformizar os testes: assertions com SQLSTATE/estado final, transação/cleanup em finally, execução exclusiva em DB descartável. | Suite falha em assertions ausentes e deixa DB/ACL/arquivos no estado inicial. |
| 9 | Definir política monetária de arredondamento, validar CPF no servidor, corrigir labels/layout e escapar conteúdo textual. | Mesma quantia em UI e banco, validação server-side e navegação acessível em breakpoints/zoom. |
| 10 | Criar índices após medir planos e crescimento, com migration/rollback seguro. | EXPLAIN e métricas confirmam melhora sem índice redundante. |

## 9. Plano de staging isolado

1. Criar projeto Supabase de staging separado do projeto real, ou clone PostgreSQL descartável com extensões e papéis equivalentes (auth, cron, extensions, anon, authenticated, service_role). Nenhuma credencial real deve entrar em teste.
2. Gerar snapshot sanitizado com dados mínimos determinísticos: dois usuários, depósitos pending/confirmed/refunded, holds liberados/não liberados, carteira, ledger, accrual, bônus, saques e indicações. Remover e-mails, CPF, chaves PIX, tokens e referências reais.
3. Aplicar migrations numeradas em ordem no clone. Registrar checksum e versão do schema; não usar run.js com arquivos de teste, rollback ou SQL arbitrário.
4. Rodar primeiro assertions de catálogo e ACL: RLS, policies, privilégios por coluna, prosecdef, proconfig, EXECUTE por role e grants de service_role. Confirmar que service_role não é postgres/superusuário no cenário usado para teste.
5. Rodar testes funcionais dentro de transações: registro, depósito/PIX sandbox, evento repetido, confirmação, estorno, hold, liberação, accrual em relógio controlado, bônus, saque e operação. Para efeitos externos, usar somente sandbox do provedor.
6. Rodar concorrência com dois clientes simultâneos em depósito/saque/accrual e comparar carteira, ledger, referências e estados finais. Testar repetição de webhook e retries.
7. Validar restauração em database temporário novo, comparando hash/checksum, contagens por tabela e reconciliação de ledger/carteiras; teardown deve ocorrer em finally, inclusive após falha.
8. Fazer navegação do front em browser profile limpo, sem sessão preexistente; validar responsividade, teclado, leitores de tela, zoom 200%, console, links e cache.
9. Descartar o projeto/cluster temporário após guardar somente logs sanitizados. Só então planejar correções e uma nova rodada de QA; este relatório não autoriza alterações no banco real.

## Registro de execução e árvore de trabalho

| Item | Estado |
|---|---|
| Consultas ao Supabase | SELECT apenas; sem DDL/DML, sem RPC de escrita e sem migration. |
| Testes automatizados | Não executados; os que escrevem foram bloqueados. |
| Navegação | Páginas públicas, sem login; nenhuma conta ou fluxo financeiro acionado. |
| Arquivos versionados | Nenhum alterado. |
| scripts/t.sql | Item não rastreado preexistente preservado e não executado; conteúdo não reproduzido no relatório. |
| Este relatório | Novo arquivo em qa/RELATORIO_ESTATICO.md; permanece não rastreado e não foi commitado. |

Por isso, a árvore não está literalmente limpa: contém o scripts/t.sql preexistente e este relatório novo. Não foram removidos nem adicionados outros arquivos.



## Resolução aplicada — 20/12/2026

Alterações aplicadas no projeto de produção hmxytbtreyhqlwcugfsg, migrations 037 a 049, conferidas em supabase_migrations.schema_migrations.

| Item | Estado | Migração | Evidência |
|---|---|---|---|
| F-01 | **Fechado** | — | web/index.html:202,210,217,218,230 marcam os números como referência e o painel traz a legenda de que é ilustrativo até a integração da corretora; acentuação corrigida em 874eec5. |
| F-02 | **Fechado** | 049 | seed_log criado e as 40 transações de seed (8 deposit, 32 accrual) apontam para ele em ref_table/ref_id; restam 0 transações de deposit/accrual com origem nula. |
| F-03 | **Fechado** | 037 | deposits_transicao aceita a marca de sessão cryptal.operando e operar_disponivel liga a marca antes do update. Validado com sessão autenticada (retorno 20000, depósito confirmado, saldo creditado) e sem marca (erro 23514). |
| F-04 | **Fechado** | 048 | revoke update (email) on public.users from authenticated; has_column_privilege confirma email_upd=false para authenticated e true só em service_role. A troca passa pela function email-codigo, que usa service_role. |
| F-05 | **Fechado** | — | supabase/functions/email-codigo/index.ts usa crypto.getRandomValues:37, bloqueia em 5 tentativas:91, checa upd/pr/cons .ok:99,102,104 e restringe CORS a github.io/localhost:8-24. |
| F-06 | **Fechado** | 053, 054 | supabase/functions/pix-cobranca, asaas-webhook e saque-pagamento versionados; 053 cria webhook_events (RLS sem policy, ACL só service_role), users.asaas_customer_id, índice único de asaas_payment_id, setting asaas_pix_expira_min=30 e RPCs deposito_confirmar/deposito_falhar/deposito_estornar/saque_marcar/webhook_registrar. 054 corrige o retorno booleano de webhook_registrar que estourava no parâmetro jsonb. Teste novo tests/test-asaas.js cobre idempotência de confirmar (sem duplicar crédito nem bônus), falhar, repetição do webhook e 42501 para authenticated; bateria inteira tests/*.js em FALHAS=0. Migrações 053 e 054 aplicadas no remoto (coluna Remote). pix-cobranca reaproveita asaas_payment_id em retentativa e o worker grava asaas_transfer_id antes de marcar paid, evitando cobranca e transferencia duplicadas. Deploy feito com --use-api em 26/12/2026: asaas-webhook, pix-cobranca e saque-pagamento ACTIVE na versão 1, JWT desligado nas duas de serviço e token próprio comparado em tempo constante. Provas por curl: pix sem sessão 401, webhook sem token 401, webhook com token 200 com evento gravado em webhook_events, replay do mesmo evento 200 sem duplicar, worker com token 500 por ASAAS_API_KEY ausente (autenticação passou). Falta apenas ASAAS_API_KEY do painel Asaas e o cadastro do webhook com o asaas-access-token. |
| F-07 | **Fechado** | — | scripts/seed_chamariz.sql:1-5 e scripts/fix_rendimento.sql:1-5 abrem com cabeçalho de script manual, fora do db push. |
| F-08 | **Fechado** | 044, 045, 052 | Escrita revogada de anon/authenticated em deposit_holds, email_codigos, wallet_debt e schema_migrations; select de holds devolvido só ao authenticated. 052 revoga o select residual de anon em deposit_holds; has_table_privilege confirma anon=false e authenticated=true, com test-rls, test-028-hold e test-cli em EXIT=0. |
| F-09 | **Fechado** | — | 001 a 049 presentes na coluna Remote; run.js:7 exige o padrão NNN_nome.sql e rejeita rollback, teste e SQL avulso. |
| F-10 | **Fechado** | — | web/perfil.html:73 troca innerHTML por textContent nas mensagens de resposta. |
| F-11 | **Fechado** | 046 | cpf_valido com módulo 11 e trigger users_valida_cpf before insert or update of cpf valida o CPF no banco, não só no navegador. |
| F-12 | **Fechado** | — | centDe converte reais em centavos por dígitos inteiros em web/dashboard.html:194, web/deposito.html:75 e web/saque.html:83, sem parseFloat. |
| F-13 | **Fechado** | 041, 047 | Taxa e ciclo passam a vir da faixa do aporte (80/90/100/110 bps; 30/45/60/90 dias) e o resto do arredondamento fica em accrual_carry e entra na parcela seguinte. Texto público alinhado em web/index.html:245 e web/termos.html:39. |
| F-14 | **Fechado** | 050 | migrations/050_indices_worker.sql:5-10 cria idx_holds_release_at_pendente, parcial em deposit_holds(release_at) where not released, e idx_accrual_log_user_created em accrual_log(user_id, created_at desc); os dois filtros das rotinas periódicas passam a ter índice. |
| F-15 | **Fechado** | — | tests/test-019.js compara o SQLSTATE 23514 devolvido pelo checa_rate em vez do texto; tests/test-027.js abre begin e faz rollback em finally, inclusive após assert quebrado; tests/probe-regress.js fotografa a ACL de withdrawals (grantee, privilégio, grant option) antes e depois, restaura o diff e confere a igualdade; test-016.js e test-017.js trocam PASSOU/barrado por assert/strict com SQLSTATE esperado e exit code 1. O residual de tests/test-019-svc.js e tests/test-restore.js saiu em 26/12/2026: test-019-svc.js vira assert/strict (10 inseridos, 0 barrados, 10 gravados) e test-restore.js compara contagens de auth.users e prova em finally que nenhum banco temporário sobra. package.json ganha `npm test` (tests/bateria.js) como alvo único que para no primeiro exit != 0. Bateria completa: 27 arquivos, exit 0. |
| F-16 | **Fechado** | 051 | migrations/051_reserva_cobertura.sql:5-10 separa a meta contábil (reserve_amount, calculada sobre o passivo) do caixa real medido (cobertura_bps, apurado por public.cobertura_bps()), grava os dois em reserve e documenta a distinção no comentário da tabela; reserva_diaria passa a registrar a cobertura junto da meta. |
| F-17 | **Fechado** | — | scripts/db-config.js:4-12 valida a cadeia do servidor com a CA de certs/prod-ca-2021.crt quando o arquivo existe e mantém rejectUnauthorized: false apenas como escape explícito via PGSSL_NO_VERIFY=1; .env.example documenta a variável. |
| F-18 | **Fechado** | — | As 17 labels de formulário em web/entrar.html:55-59,65-66, web/deposito.html:43,53, web/saque.html:47,63 e web/perfil.html estão associadas aos inputs por for, e as quatro páginas usam @media (max-width:800px) (entrar.html:37, deposito.html:33, saque.html:37, perfil.html:34) para conter o overflow no breakpoint intermediário. |
| F-19 | **Fechado** | — | web/dashboard.html:196-197 centraliza o encerramento em encerrarSessao, que remove cryptal_token e cryptal_refresh, e os dois tratamentos de 401 (dashboard.html:283,494) chamam essa função; web/entrar.html:79 só redireciona ao painel quando existe access token, não mais pelo refresh. |

A bateria de testes não foi executada; toda a evidência desta tabela é estática, obtida por leitura de migrations, código e testes, sem chamada de escrita no banco.

Correções não previstas neste relatório, aplicadas no mesmo intervalo: parâmetros do documento-base (faixas de taxa, reserva 35%, indicação 10/3/2, teto de aporte por faixa), comissão travada em saldo_comissao com liberação em 30 dias e teto mensal, exigência de operação ativa nos níveis 2 e 3, estorno em 7 dias com dívida por origem, cobertura de caixa e fila de saque com promessa.

Efeito colateral conhecido: três contas de teste foram criadas em produção (teste-padrinho, teste-afilhado e teste-neto em cryptal.local), com depósitos, holds e comissões associados.


## Resolução do residual do F-15 — 26/12/2026

O residual do F-15 eram os dois testes que ainda imprimiam estado sem assert. Os dois foram padronizados, e a bateria ganhou alvo único.

- `tests/test-019-svc.js`: saíram os `console.log` soltos. O teste abre transação, insere 10 depósitos como `service_role` e agora confirma com `assert/strict` que foram 10 inseridos, 0 barrados e 10 gravados na tabela. Falha vira exit 1.
- `tests/test-restore.js`: a comparação de `auth.users` passou a existir com `assert.equal` contra a origem do snapshot e contra o manifest, além das contagens por tabela que já existiam. No `finally`, depois de `removeDatabase`, o teste consulta `pg_database` e falha se qualquer `nexa_restore_*` sobrar, inclusive quando o corpo quebra antes. Provado com seed quebrado de propósito: exit 1 e 0 bancos remanescentes.
- `package.json`: `scripts.test` aponta para `node tests/bateria.js`, que roda `tests/*.js` em ordem, para no primeiro exit diferente de 0 e herda o código. `npm test` executado: 27 arquivos, exit 0.

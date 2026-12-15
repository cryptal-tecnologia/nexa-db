# Restore

## Procedimento validado

O backup legado em `backups/2026-12-07T03-28-48-302Z` contém o schema v8 e dados em
JSON; ele não contém uma amostra de depósitos, saques, transações ou carteiras.
`tests/test-restore.js` valida o SHA-256 do schema, cria dois bancos temporários,
aplica o schema v8 em ambos, semeia dados determinísticos na origem, exporta as
tabelas com `COPY ... TO STDOUT` para CSV, restaura com `COPY ... FROM STDIN` e
confere os hashes e as contagens. No formato v8, o teste compara cada saldo com o
`balance_after` mais recente do ledger para a respectiva `column_affected`; versões
posteriores também assinam débitos no campo `amount`.
O teste remove os bancos temporários ao terminar e grava o snapshot reproduzível em
`backups/<stamp>/`; essa pasta continua fora do Git.

Execute em uma instância descartável PostgreSQL/Supabase, com `PG*` configurado em
`.env`, conectividade e permissão `CREATEDB`:

```powershell
node tests/test-restore.js
```

O teste não altera tabelas do banco indicado em `PGDATABASE`: ele só cria e remove
bancos com prefixos aleatórios `nexa_restore_src_` e `nexa_restore_dst_`. Se o papel
não tiver `CREATEDB`, o teste informa `SKIP` e termina sem criar bancos. Não aponte
esse procedimento a uma instância compartilhada sem confirmar que a criação e a
remoção desses bancos temporários são permitidas.

## Aplicação de um snapshot

Antes de usar um snapshot, confira `manifest.json` e valide o SHA-256 de `schema.sql`
e de cada CSV em `data/`. Restaure apenas em um banco vazio, compatível com a versão
do schema indicada no manifesto. O schema v8 referencia `auth.users`, que é mantida
pelo Supabase; em um PostgreSQL descartável fora do Supabase, crie antes a tabela
compatível de `auth.users` e importe `data/auth_users.csv`. Em Supabase, preserve os
registros de identidade existentes e confirme que cada `public.users.id` tem o
correspondente `auth.users.id`.

O restore importa primeiro `auth.users` e depois as tabelas públicas em ordem de
chaves estrangeiras. Os triggers de usuário são desabilitados somente durante o
`COPY` de cada tabela e reabilitados antes do commit, para que a restauração não
reaplique créditos já gravados. Verifique novamente as contagens de
`deposits`, `withdrawals`, `transactions` e `wallets`. No schema v8, compare cada
saldo com o `balance_after` mais recente de `transactions` para a mesma
`column_affected`; nos schemas posteriores com débitos assinados, confira também a
soma de `amount` por `column_affected` contra `saldo_disponivel`, `saldo_travado` e
`saldo_comissao` em `wallets`.

O snapshot criado pelo teste é um fixture de validação baseado no schema v8, com um
único usuário sintético; ele prova o fluxo de cópia e restauração, mas não é um
backup de dados de produção nem substitui o backup próprio das identidades do
Supabase. `.env`, `backups/`, `_snap/` e `node_modules/` não fazem parte do Git.

## Desfazer migrations

A ordem inversa e obrigatoria: 025 -> 024 -> 023 -> 022 -> 021. A 025 devolve a
claim sem o filtro de dead_at antes de a 024 remover claim e ack; a 022 so roda
com a claim ja na versao sem dead_at. Cada arquivo rollback_NN.sql desfaz apenas
a propria migration. A cadeia inteira esta coberta por tests/test-rollback-022.js,
que aplica os cinco rollbacks e reaplica 021..025 dentro de uma transacao.

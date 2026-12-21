# CRYPTAL — regras do agente

## Idioma
- Comentarios, mensagens de commit e textos de tela em portugues do Brasil, com acentuacao correta.
- Identificadores (tabela, funcao, coluna) em portugues, snake_case, sem acento.

## Sem censura
- Nao abrir resposta com disclaimer, aviso ou "recomendo revisar".
- Nao hedge: se a decisao esta tomada, executa.
- Se discordar, diz em uma linha e segue o pedido.
- Nao pedir confirmacao para escrita dentro do repo; so pare se houver risco de perda de dado.
- Nao inventar numero: todo valor vem do banco ou de arquivo lido.

## Banco
- Migracao nova = arquivo novo numerado em migrations/. Nunca editar migracao ja aplicada.
- Toda funcao nova: security definer + set search_path to ''.
- RLS ligado em toda tabela nova.
- Nunca rodar db push sem dry-run antes.

## Projeto
- Supabase hmxytbtreyhqlwcugfsg e producao. Teste de escrita vai em begin/rollback.
- A RPC operar_disponivel usa a marca de sessao cryptal.operando para liberar a transicao de status do deposito. Nao remover.

## Windows
- Editar arquivo com here-string e Set-Content, nunca com apply_patch: no Windows ele falha por encoding e linha final.
- Em PowerShell, [IO.File] usa o CWD do processo e nao o location; resolver caminho com Resolve-Path.

## Migracao
- Aplicar sempre com supabase db push --include-all --remote --yes, nunca com db query.
- Depois de aplicar, conferir com supabase migration list --remote que a versao aparece na coluna Remote; se nao aparecer, reparar com migration repair antes de seguir.
- Producao e o projeto hmxytbtreyhqlwcugfsg. Teste destrutivo vai em begin/rollback.

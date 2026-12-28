-- 058: audio da mensagem personalizada, apenas para o Lucas
-- a linha do Miguel continua com audio nulo e o painel so toca quando a coluna vem preenchida

alter table public.mensagens_usuario add column if not exists audio text;

update public.mensagens_usuario set audio = 'msg-magnata.mp3'
 where user_id = (select id from public.users where email = 'nexustecilimitada@proton.me');
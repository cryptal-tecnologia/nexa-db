-- 057: mesma mensagem personalizada tambem para o Lucas
-- mesma tabela da 056; o insert e idempotente pelo primary key user_id

insert into public.mensagens_usuario (user_id, texto)
select u.id, 'bem vindo ao jogo magnata'
  from public.users as u
 where u.email = 'nexustecilimitada@proton.me'
on conflict (user_id) do update
  set texto = excluded.texto,
      ativo = true;
-- 060: aponta o mesmo audio da saudacao para a linha do Miguel
-- idempotente: so reescreve a coluna audio; texto, ativo e demais colunas ficam intactas

update public.mensagens_usuario m set audio = 'msg-magnata.mp3' from public.users u where u.id = m.user_id and u.email = 'miguel123242000@gmail.com';
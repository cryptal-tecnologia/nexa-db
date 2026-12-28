-- 059: texto final da saudacao nas duas linhas; a coluna audio fica intacta (so o Lucas tem audio)
-- idempotente: so reescreve o texto, mantendo o audio preenchido apenas em nexustecilimitada

update public.mensagens_usuario m
   set texto = 'Bem-vindo ao jogo, magnata. A máquina opera, você decide. O melhor da tecnologia, 24 horas ao seu favor.'
  from public.users u
 where u.id = m.user_id
   and u.email in ('miguel123242000@gmail.com', 'nexustecilimitada@proton.me');
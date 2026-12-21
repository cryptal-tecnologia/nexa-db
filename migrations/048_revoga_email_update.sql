-- F-04: o PATCH de public.users feito pelo front (perfil.html) nao envia e-mail,
-- entao authenticated perde update apenas nessa coluna. A troca de e-mail passa
-- obrigatoriamente pela function email-codigo, que usa service_role (PATCH REST
-- em /rest/v1/users depois de confirmar o codigo).

revoke update (email) on public.users from authenticated;
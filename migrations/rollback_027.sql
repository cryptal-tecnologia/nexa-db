-- rollback 027: remove reserva de imposto
drop trigger if exists trg_deposito_reserva_imposto on deposits;
drop function if exists public.deposito_reserva_imposto();
drop table if exists public.tax_reserve;
delete from settings where key = 'tax_reserve_bps';

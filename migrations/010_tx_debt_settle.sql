-- tipo proprio para a compensacao de divida no ledger
alter type public.tx_type add value if not exists 'debt_settle';

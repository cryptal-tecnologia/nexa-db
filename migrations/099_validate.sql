SELECT count(*) AS tabelas FROM pg_tables WHERE schemaname='public';
SELECT key,value FROM settings ORDER BY key;
SELECT column_name,data_type FROM information_schema.columns WHERE table_name='wallets' ORDER BY ordinal_position;
SELECT tablename,rowsecurity FROM pg_tables WHERE schemaname='public' ORDER BY tablename;

# Restauro

Cada pasta em backups/ é um ponto no tempo. Verificar o sha256 de schema.sql contra manifest.json antes de usar. Restauro do schema: psql -f backups/<stamp>/schema.sql (sem psql: node run.js backups/<stamp>/schema.sql). Dados: ficheiros data/<tabela>.json, uma linha JSON por registo. schema_migrations guarda versões já aplicadas. O .env não faz parte do backup.

require("dotenv").config();
const { Client } = require("pg");
(async () => {
  const c = new Client({ host: process.env.PGHOST, port: 5432, user: process.env.PGUSER, password: process.env.PGPASSWORD, database: process.env.PGDATABASE, ssl: { rejectUnauthorized: false } });
  await c.connect();
  const f = await c.query("select proname, prosecdef, proowner::regrole as owner, proconfig, pg_get_function_identity_arguments(oid) as args from pg_proc where proname in ('reserva_diaria','deposits_referral','deposits_referral_estorno')");
  console.table(f.rows);
  const g = await c.query("select routine_name, grantee, privilege_type from information_schema.role_routine_grants where routine_name in ('reserva_diaria','deposits_referral','deposits_referral_estorno') order by routine_name, grantee");
  console.table(g.rows);
  const j = await c.query("select jobid, jobname, schedule, username, active, left(command,80) as cmd from cron.job");
  console.table(j.rows);
  await c.end();
})();
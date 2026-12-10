require('dotenv').config();
const { Client } = require('pg');
const { ssl } = require('./db-config');

const client = new Client({
  host: process.env.PGHOST,
  port: Number(process.env.PGPORT || 5432),
  user: process.env.PGUSER,
  password: process.env.PGPASSWORD,
  database: process.env.PGDATABASE || 'postgres',
  ssl,
});

(async () => {
  let inTransaction = false;
  try {
    await client.connect();
    await client.query('begin');
    inTransaction = true;

    await client.query(`
      do $$
      begin
        if not exists (select 1 from pg_roles where rolname = 'anon') then
          create role anon nologin;
        end if;
        if not exists (select 1 from pg_roles where rolname = 'authenticated') then
          create role authenticated nologin;
        end if;
        if not exists (select 1 from pg_roles where rolname = 'service_role') then
          create role service_role nologin bypassrls;
        else
          alter role service_role bypassrls;
        end if;
      end
      $$;
    `);

    await client.query('create schema if not exists auth');
    await client.query(`
      create table if not exists auth.users (
        instance_id uuid default '00000000-0000-0000-0000-000000000000',
        id uuid primary key,
        aud text default 'authenticated',
        role text default 'authenticated',
        email text,
        encrypted_password text default 'ci-only',
        email_confirmed_at timestamptz default now(),
        created_at timestamptz not null default now(),
        updated_at timestamptz not null default now(),
        raw_user_meta_data jsonb not null default '{}'::jsonb
      );
    `);
    await client.query(`
      create or replace function auth.uid()
      returns uuid
      language sql
      stable
      as $$
        select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid
      $$;
    `);
    await client.query('grant usage on schema auth to anon, authenticated, service_role');
    await client.query('grant select on auth.users to authenticated');

    await client.query(`
      create table if not exists public.schema_migrations (
        version text primary key,
        applied_at timestamptz not null default now()
      );
    `);
    await client.query('alter default privileges in schema public grant select on tables to authenticated');
    await client.query('alter default privileges in schema public grant all on tables to service_role');

    await client.query('commit');
    inTransaction = false;
    console.log('CI bootstrap ready.');
  } catch (error) {
    if (inTransaction) await client.query('rollback').catch(() => {});
    console.error('CI bootstrap failed:', error.message);
    process.exitCode = 1;
  } finally {
    await client.end().catch(() => {});
  }
})().catch((error) => {
  console.error('CI bootstrap failed:', error.message);
  process.exitCode = 1;
});

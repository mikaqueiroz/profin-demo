-- Stub mínimo do que o Supabase fornece (schema auth, auth.uid() e papéis), para rodar as
-- migrations em Postgres puro: testes de SQL (scripts/test-sql.mjs) e modo demo (PGlite).
-- NÃO aplicar no Supabase real.

create schema if not exists auth;

create table auth.users (
  id                 uuid primary key default gen_random_uuid(),
  email              text,
  raw_user_meta_data jsonb not null default '{}'::jsonb,
  created_at         timestamptz not null default now()
);

-- O "usuário logado" é definido com: select set_config('request.jwt.claim.sub', '<uuid>', false)
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
$$;

do $$ begin create role anon          nologin; exception when duplicate_object then null; end $$;
do $$ begin create role authenticated nologin; exception when duplicate_object then null; end $$;
do $$ begin create role service_role  nologin; exception when duplicate_object then null; end $$;

-- No Supabase real, estes privilégios já existem.
grant usage on schema auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated, service_role;

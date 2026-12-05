-- ProFin — LIMPA o banco para reinstalar do zero (use só se a instalação ficou pela metade).
-- ATENÇÃO: apaga tudo do schema "public" (todas as tabelas e dados do ProFin). Não toca em usuários do Supabase Auth.
-- Depois de rodar este arquivo com sucesso, rode 00_instalar_tudo.sql de novo.

drop trigger if exists trg_guard_email_domain on auth.users;
drop trigger if exists trg_handle_new_user on auth.users;

drop schema if exists public cascade;
create schema public;

-- Permissões padrão do schema public no Supabase
grant usage on schema public to postgres, anon, authenticated, service_role;
grant all on schema public to postgres, service_role;
alter default privileges in schema public grant all on tables to postgres, service_role;
alter default privileges in schema public grant all on functions to postgres, service_role;
alter default privileges in schema public grant all on sequences to postgres, service_role;

-- ProFin 0001 — Acesso restrito ao domínio da empresa, perfis e papéis.
--
-- A trava de domínio mora AQUI, no banco: nenhum usuário de outro domínio consegue
-- sequer ser criado em auth.users (Google OAuth, magic link, signup por e-mail, API).
-- O front-end apenas melhora a experiência (dica `hd` do Google + mensagem amigável).

create type public.app_role as enum ('admin', 'analista', 'cx', 'gestao');

-- Linha única com o domínio permitido (sem "@"). Troque aqui se o domínio mudar.
create table public.config_acesso (
  id                boolean primary key default true check (id),
  dominio_permitido text not null default 'example.com'
    check (dominio_permitido = lower(dominio_permitido) and dominio_permitido !~ '[@\s]')
);
insert into public.config_acesso default values;

-- E-mails que entram como Administrador no primeiro login (bootstrap).
-- Todos os demais entram como "gestao" (somente leitura) até um admin promover.
create table public.admins_iniciais (
  email     text primary key check (email = lower(email)),
  criado_em timestamptz not null default now()
);

create table public.profiles (
  id         uuid primary key references auth.users (id) on delete cascade,
  email      text not null unique,
  nome       text,
  role       public.app_role not null default 'gestao',
  ativo      boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid
);

-- ── Trava de domínio ────────────────────────────────────────────────────────
create or replace function public.guard_email_domain() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  v_dom text;
begin
  select dominio_permitido into v_dom from public.config_acesso where id;
  if new.email is null
     or lower(new.email) !~ ('^[^@[:space:]]+@' || replace(v_dom, '.', '\.') || '$') then
    raise exception 'Acesso restrito a contas @%.', v_dom using errcode = 'P0001';
  end if;
  return new;
end $$;

create trigger trg_guard_email_domain
  before insert or update of email on auth.users
  for each row execute function public.guard_email_domain();

-- ── Perfil criado automaticamente no primeiro login ─────────────────────────
create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, nome, role)
  values (
    new.id,
    lower(new.email),
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', split_part(new.email, '@', 1)),
    case when exists (select 1 from public.admins_iniciais a where a.email = lower(new.email))
         then 'admin'::public.app_role else 'gestao'::public.app_role end
  );
  return new;
end $$;

create trigger trg_handle_new_user
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ── Funções de autorização usadas pelas políticas RLS ───────────────────────
-- Exigem perfil ativo E e-mail dentro do domínio (defesa em profundidade).
create or replace function public.profin_role() returns public.app_role
language sql stable security definer set search_path = public as $$
  select p.role
    from public.profiles p
    join public.config_acesso c on c.id
   where p.id = auth.uid()
     and p.ativo
     and lower(split_part(p.email, '@', 2)) = c.dominio_permitido
$$;

create or replace function public.has_role(variadic roles public.app_role[]) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.profin_role() = any (roles), false)
$$;

create or replace function public.is_member() returns boolean
language sql stable security definer set search_path = public as $$
  select public.profin_role() is not null
$$;

-- ── Proteções do cadastro de usuários ───────────────────────────────────────
create or replace function public.touch_profile() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  -- nunca deixar o sistema sem administrador ativo
  if (old.role = 'admin' and old.ativo) and (new.role <> 'admin' or not new.ativo)
     and not exists (select 1 from public.profiles p where p.id <> old.id and p.role = 'admin' and p.ativo) then
    raise exception 'O sistema precisa de pelo menos um administrador ativo.';
  end if;
  return new;
end $$;

create trigger trg_touch_profile
  before update on public.profiles
  for each row execute function public.touch_profile();

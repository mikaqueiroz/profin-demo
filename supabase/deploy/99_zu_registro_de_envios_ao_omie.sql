-- ProFin — atualização 0148 (Registro dos envios ao Omie: planilha só com o que mudou). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0148 — Registro interno dos envios ao Omie (etapa 3): importar no Omie só o que mudou.
-- Cada planilha gerada (de contratos ou de empresas) fica registrada: quando, quem, quantos registros e o que foi para ela. Para cada contrato e cada empresa guarda-se a impressão digital (hash) do conteúdo
-- enviado; a planilha seguinte pode levar “somente novos e alterados desde o último envio” comparando o conteúdo de hoje com esse hash.
--   • omie_exportacoes / omie_exportacao_itens: o registro de cada geração (status: gerada → confirmada quando o usuário diz que importou no Omie);
--   • omie_envio_estado: o último envio CONFIRMADO de cada contrato/empresa (só ele conta como “já está no Omie”);
--   • omie_exportacao_registrar / _confirmar / _descartar, omie_baseline_registrar (marca o que veio do Omie como já enviado);
--   • fn_omie_estado, fn_omie_exportacoes, fn_omie_exportacao_itens: leituras para a tela.
-- Ao confirmar um envio de contratos, contratos.omie_planilha_em é preenchido (o filtro “pendentes de envio” de Contratos continua valendo). Pode ser rodado de novo sem erro.

create table if not exists public.omie_exportacoes (
  id            bigint generated always as identity primary key,
  tipo          text not null check (tipo in ('contratos', 'empresas')),
  escopo        text not null check (escopo in ('alterados', 'todos', 'baseline')),
  arquivo       text,
  opcoes        jsonb not null default '{}'::jsonb,
  qtd           int not null default 0,
  gerada_em     timestamptz not null default now(),
  gerada_por    uuid default auth.uid(),
  confirmada_em timestamptz,
  confirmada_por uuid
);
create table if not exists public.omie_exportacao_itens (
  exportacao_id bigint not null references public.omie_exportacoes (id) on delete cascade,
  chave         text not null,
  hash          text not null,
  situacao      text not null check (situacao in ('novo', 'alterado', 'igual', 'baseline')),
  primary key (exportacao_id, chave)
);
create table if not exists public.omie_envio_estado (
  tipo          text not null check (tipo in ('contratos', 'empresas')),
  chave         text not null,
  hash          text not null,
  exportacao_id bigint references public.omie_exportacoes (id) on delete set null,
  enviado_em    timestamptz not null default now(),
  primary key (tipo, chave)
);
create index if not exists ix_omie_exportacoes_tipo on public.omie_exportacoes (tipo, gerada_em desc);
alter table public.omie_exportacoes enable row level security;
alter table public.omie_exportacao_itens enable row level security;
alter table public.omie_envio_estado enable row level security;
drop policy if exists omie_exportacoes_select on public.omie_exportacoes;
create policy omie_exportacoes_select on public.omie_exportacoes for select to authenticated using ((select public.is_member()));
drop policy if exists omie_exportacao_itens_select on public.omie_exportacao_itens;
create policy omie_exportacao_itens_select on public.omie_exportacao_itens for select to authenticated using ((select public.is_member()));
drop policy if exists omie_envio_estado_select on public.omie_envio_estado;
create policy omie_envio_estado_select on public.omie_envio_estado for select to authenticated using ((select public.is_member()));
grant select on public.omie_exportacoes, public.omie_exportacao_itens, public.omie_envio_estado to authenticated;

-- registra a planilha gerada: itens = [{chave, hash, situacao}]; fica “gerada” até ser confirmada
create or replace function public.omie_exportacao_registrar(p_tipo text, p_escopo text, p_arquivo text, p_itens jsonb, p_opcoes jsonb default '{}'::jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para registrar envios ao Omie.' using errcode = '42501'; end if;
  if p_tipo not in ('contratos', 'empresas') then raise exception 'Tipo de envio inválido.'; end if;
  if p_escopo not in ('alterados', 'todos') then raise exception 'Escopo de envio inválido.'; end if;
  if p_itens is null or jsonb_typeof(p_itens) <> 'array' or jsonb_array_length(p_itens) = 0 then raise exception 'Nenhum registro para o envio.'; end if;
  insert into public.omie_exportacoes (tipo, escopo, arquivo, opcoes, qtd) values (p_tipo, p_escopo, p_arquivo, coalesce(p_opcoes, '{}'::jsonb), jsonb_array_length(p_itens)) returning id into v_id;
  insert into public.omie_exportacao_itens (exportacao_id, chave, hash, situacao)
  select v_id, x.chave, x.hash, coalesce(x.situacao, 'novo') from jsonb_to_recordset(p_itens) as x(chave text, hash text, situacao text)
   where nullif(trim(coalesce(x.chave, '')), '') is not null and nullif(trim(coalesce(x.hash, '')), '') is not null
  on conflict (exportacao_id, chave) do nothing;
  return v_id;
end $$;

-- o usuário importou no Omie: o conteúdo enviado passa a ser o “já enviado” de cada contrato/empresa
create or replace function public.omie_exportacao_confirmar(p_id bigint) returns int
language plpgsql security definer set search_path = public as $$
declare e public.omie_exportacoes; v_n int;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para confirmar envios ao Omie.' using errcode = '42501'; end if;
  select * into e from public.omie_exportacoes where id = p_id;
  if not found then raise exception 'Envio % não encontrado.', p_id; end if;
  if e.confirmada_em is not null then raise exception 'Este envio já foi confirmado.'; end if;
  insert into public.omie_envio_estado (tipo, chave, hash, exportacao_id, enviado_em)
  select e.tipo, i.chave, i.hash, e.id, now() from public.omie_exportacao_itens i where i.exportacao_id = p_id
  on conflict (tipo, chave) do update set hash = excluded.hash, exportacao_id = excluded.exportacao_id, enviado_em = excluded.enviado_em;
  get diagnostics v_n = row_count;
  if e.tipo = 'contratos' then update public.contratos set omie_planilha_em = now() where numero in (select chave from public.omie_exportacao_itens where exportacao_id = p_id); end if;
  update public.omie_exportacoes set confirmada_em = now(), confirmada_por = auth.uid() where id = p_id;
  return v_n;
end $$;

-- gerou por engano ou não importou: descarta o envio ainda não confirmado
create or replace function public.omie_exportacao_descartar(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para descartar envios ao Omie.' using errcode = '42501'; end if;
  if exists (select 1 from public.omie_exportacoes where id = p_id and confirmada_em is not null) then raise exception 'Envio já confirmado não pode ser descartado.'; end if;
  delete from public.omie_exportacoes where id = p_id;
  if not found then raise exception 'Envio % não encontrado.', p_id; end if;
end $$;

-- “o que já existe no Omie” (contratos e empresas que vieram de lá) conta como já enviado, para o primeiro envio incremental não levar tudo de novo
create or replace function public.omie_baseline_registrar(p_tipo text, p_itens jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para registrar envios ao Omie.' using errcode = '42501'; end if;
  if p_tipo not in ('contratos', 'empresas') then raise exception 'Tipo de envio inválido.'; end if;
  if p_itens is null or jsonb_typeof(p_itens) <> 'array' or jsonb_array_length(p_itens) = 0 then raise exception 'Nenhum registro para marcar.'; end if;
  insert into public.omie_exportacoes (tipo, escopo, arquivo, qtd, confirmada_em, confirmada_por) values (p_tipo, 'baseline', 'situação atual do Omie', jsonb_array_length(p_itens), now(), auth.uid()) returning id into v_id;
  insert into public.omie_exportacao_itens (exportacao_id, chave, hash, situacao)
  select v_id, x.chave, x.hash, 'baseline' from jsonb_to_recordset(p_itens) as x(chave text, hash text) where nullif(trim(coalesce(x.chave, '')), '') is not null and nullif(trim(coalesce(x.hash, '')), '') is not null
  on conflict (exportacao_id, chave) do nothing;
  insert into public.omie_envio_estado (tipo, chave, hash, exportacao_id, enviado_em)
  select p_tipo, i.chave, i.hash, v_id, now() from public.omie_exportacao_itens i where i.exportacao_id = v_id
  on conflict (tipo, chave) do update set hash = excluded.hash, exportacao_id = excluded.exportacao_id, enviado_em = excluded.enviado_em;
  return v_id;
end $$;

create or replace function public.fn_omie_estado(p_tipo text, p_chaves text[] default null) returns table (chave text, hash text, enviado_em timestamptz, exportacao_id bigint)
language sql stable as $$
  select s.chave, s.hash, s.enviado_em, s.exportacao_id from public.omie_envio_estado s where s.tipo = p_tipo and (p_chaves is null or s.chave = any (p_chaves)) order by s.chave
$$;

create or replace function public.fn_omie_exportacoes(p_tipo text default null, p_limite int default 100)
returns table (id bigint, tipo text, escopo text, arquivo text, qtd int, gerada_em timestamptz, por text, confirmada_em timestamptz, confirmada_por text, novos int, alterados int)
language sql stable as $$
  select e.id, e.tipo, e.escopo, e.arquivo, e.qtd, e.gerada_em, g.nome, e.confirmada_em, c.nome,
         (select count(*)::int from public.omie_exportacao_itens i where i.exportacao_id = e.id and i.situacao = 'novo'),
         (select count(*)::int from public.omie_exportacao_itens i where i.exportacao_id = e.id and i.situacao = 'alterado')
    from public.omie_exportacoes e left join public.profiles g on g.id = e.gerada_por left join public.profiles c on c.id = e.confirmada_por
   where p_tipo is null or e.tipo = p_tipo
   order by e.gerada_em desc, e.id desc limit greatest(1, least(coalesce(p_limite, 100), 500))
$$;

create or replace function public.fn_omie_exportacao_itens(p_id bigint) returns table (chave text, situacao text)
language sql stable as $$ select i.chave, i.situacao from public.omie_exportacao_itens i where i.exportacao_id = p_id order by i.chave $$;

grant execute on function public.omie_exportacao_registrar(text, text, text, jsonb, jsonb), public.omie_exportacao_confirmar(bigint), public.omie_exportacao_descartar(bigint), public.omie_baseline_registrar(text, jsonb),
  public.fn_omie_estado(text, text[]), public.fn_omie_exportacoes(text, int), public.fn_omie_exportacao_itens(bigint) to authenticated;

notify pgrst, 'reload schema';
select public.registrar_versao(148, 'registro_de_envios_ao_omie');

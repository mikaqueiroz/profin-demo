-- ProFin — atualização 0113 (medições de placas por cliente: importar o relatório de placas do Opslog e exportar a medição de cada empresa). Para bancos que JÁ rodaram 0112. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0113 — Medições de placas por cliente.
-- A medição que se manda ao cliente é o relatório de placas do Opslog (empresa, unidade, status, usada para, placa, marca, modelo, tipo, km e data de cadastro) filtrado para a empresa dele.
--   • fat_placas       as placas do relatório importado, por competência (uma linha por placa);
--   • medicao_cliente  como cada empresa sai na medição: nome do arquivo (apelido), uma aba por unidade, só unidades operacionais;
--   • importar_fat_placas(competência, linhas, limpar, arquivo)  importação em lotes (o primeiro lote, com limpar = verdadeiro, substitui a competência);
--   • fn_medicao_empresas(competência)  empresas do relatório com unidades, placas, operacionais e a conferência com o consolidado do mês;
--   • fn_medicao_placas(competência, empresas, só operacionais)  as placas que entram na medição, ordenadas por unidade;
--   • medicao_definir(empresa, apelido, aba por unidade, só operacionais)  guarda a configuração da empresa.
-- Só lê o relatório e o consolidado: nada é enviado ao Omie. Pode ser rodado de novo sem erro.

create table if not exists public.fat_placas (
  id               bigint generated always as identity primary key,
  competencia      date not null check (competencia = date_trunc('month', competencia)::date),
  empresa          text not null,
  unidade          text not null default '',
  status_unidade   boolean,
  usada_para       text,
  placa            text not null,
  marca            text,
  modelo           text,
  tipo             text,
  km_atual         numeric,
  cadastrado_em    timestamp,
  arquivo          text
);
create unique index if not exists fat_placas_unica_idx on public.fat_placas (competencia, empresa, unidade, placa);
create index if not exists fat_placas_empresa_idx on public.fat_placas (competencia, empresa);

create table if not exists public.medicao_cliente (
  empresa             text primary key,
  apelido             text,
  aba_por_unidade     boolean not null default false,
  somente_operacional boolean not null default false,
  atualizado_em       timestamptz not null default now()
);

alter table public.fat_placas enable row level security;
alter table public.medicao_cliente enable row level security;
drop policy if exists fat_placas_select on public.fat_placas;
create policy fat_placas_select on public.fat_placas for select to authenticated using ((select public.is_member()));
drop policy if exists medicao_cliente_select on public.medicao_cliente;
create policy medicao_cliente_select on public.medicao_cliente for select to authenticated using ((select public.is_member()));
-- só leitura direta: a escrita passa pelas funções (importar_fat_placas e medicao_definir)
grant select on public.fat_placas, public.medicao_cliente to authenticated;

-- Importação do relatório de placas, em lotes. p_limpar apaga a competência antes do 1º lote. Placa repetida na mesma empresa e unidade conta uma vez.
create or replace function public.importar_fat_placas(p_competencia date, p_linhas jsonb, p_limpar boolean default false, p_arquivo text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_comp date := date_trunc('month', p_competencia)::date; v_n int;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para importar o relatório de placas.' using errcode = '42501'; end if;
  if p_linhas is null or jsonb_typeof(p_linhas) <> 'array' or jsonb_array_length(p_linhas) = 0 then raise exception 'O lote do relatório de placas está vazio.'; end if;
  if p_limpar then delete from public.fat_placas where competencia = v_comp; end if;
  insert into public.fat_placas (competencia, empresa, unidade, status_unidade, usada_para, placa, marca, modelo, tipo, km_atual, cadastrado_em, arquivo)
  select v_comp, trim(x.empresa), coalesce(trim(x.unidade), ''), x.status_unidade, upper(nullif(trim(x.usada_para), '')), upper(trim(x.placa)), nullif(trim(x.marca), ''), nullif(trim(x.modelo), ''), nullif(trim(x.tipo), ''), x.km_atual, x.cadastrado_em, p_arquivo
    from jsonb_to_recordset(p_linhas) as x(empresa text, unidade text, status_unidade boolean, usada_para text, placa text, marca text, modelo text, tipo text, km_atual numeric, cadastrado_em timestamp)
   where nullif(trim(coalesce(x.empresa, '')), '') is not null and nullif(trim(coalesce(x.placa, '')), '') is not null
  on conflict (competencia, empresa, unidade, placa) do nothing;
  get diagnostics v_n = row_count;
  return jsonb_build_object('competencia', v_comp, 'placas', v_n);
end $$;

-- Empresas do relatório do mês, com a conferência das placas contra o consolidado (mesmo nome de empresa).
create or replace function public.fn_medicao_empresas(p_competencia date) returns table (
  empresa text, unidades int, placas int, operacionais int, consolidado_placas int, apelido text, aba_por_unidade boolean, somente_operacional boolean)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  p as (
    select x.empresa, count(distinct x.unidade)::int as unidades, count(*)::int as placas,
           (count(*) filter (where upper(coalesce(x.usada_para, '')) = 'OPERACIONAL'))::int as operacionais
      from public.fat_placas x where x.competencia = (select comp from c) group by x.empresa),
  u as (
    select lower(trim(f.empresa)) as e, sum(f.placas)::int as placas
      from public.fat_uso f where f.competencia = (select comp from c) group by lower(trim(f.empresa)))
  select p.empresa, p.unidades, p.placas, p.operacionais, u.placas, m.apelido, coalesce(m.aba_por_unidade, false), coalesce(m.somente_operacional, false)
    from p left join u on u.e = lower(trim(p.empresa)) left join public.medicao_cliente m on m.empresa = p.empresa
   order by p.empresa
$$;

-- Placas que entram na medição das empresas escolhidas (opcionalmente só as de unidades operacionais), por unidade e data de cadastro.
create or replace function public.fn_medicao_placas(p_competencia date, p_empresas text[], p_somente_operacional boolean default false) returns table (
  empresa text, unidade text, status_unidade boolean, usada_para text, placa text, marca text, modelo text, tipo text, km_atual numeric, cadastrado_em timestamp)
language sql stable as $$
  select x.empresa, x.unidade, x.status_unidade, x.usada_para, x.placa, x.marca, x.modelo, x.tipo, x.km_atual, x.cadastrado_em
    from public.fat_placas x
   where x.competencia = date_trunc('month', p_competencia)::date and x.empresa = any (p_empresas)
     and (not coalesce(p_somente_operacional, false) or upper(coalesce(x.usada_para, '')) = 'OPERACIONAL')
   order by x.empresa, x.unidade, x.cadastrado_em nulls last, x.placa
$$;

-- Guarda como a empresa sai na medição (nome do arquivo, uma aba por unidade, só operacionais).
create or replace function public.medicao_definir(p_empresa text, p_apelido text, p_aba_por_unidade boolean, p_somente_operacional boolean) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para configurar as medições.' using errcode = '42501'; end if;
  if nullif(trim(coalesce(p_empresa, '')), '') is null then raise exception 'Informe a empresa.'; end if;
  insert into public.medicao_cliente (empresa, apelido, aba_por_unidade, somente_operacional, atualizado_em)
  values (trim(p_empresa), nullif(trim(coalesce(p_apelido, '')), ''), coalesce(p_aba_por_unidade, false), coalesce(p_somente_operacional, false), now())
  on conflict (empresa) do update set apelido = excluded.apelido, aba_por_unidade = excluded.aba_por_unidade, somente_operacional = excluded.somente_operacional, atualizado_em = now();
end $$;

notify pgrst, 'reload schema';

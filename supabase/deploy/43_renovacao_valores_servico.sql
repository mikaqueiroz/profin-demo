-- ProFin — atualização 0043 (renovação: valores atualizados por serviço, a partir do relatório de faturamento por serviço do período anterior). Para bancos que JÁ rodaram 0042. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0043 — Renovação de contratos: valores atualizados POR SERVIÇO.
-- O Financeiro atualiza a planilha padrão de valores por serviço depois de cada renovação. Para saber o que mudar em cada cliente, o sistema
-- guarda o relatório do Omie “Faturamento por cliente e serviço” do PERÍODO ANTERIOR à renovação (renovação de novembro → relatório de outubro,
-- 01/10 a 31/10) e aplica o reajuste de cada contrato aos serviços faturados:
--   valor novo do serviço = valor unitário faturado × (valor novo do contrato ÷ valor atual do contrato)   (isenção de valor ou “Sem índice” = fator 1);
--   serviços pontuais (tipo de faturamento “N/D” ou implantação) não são reajustados.
-- O relatório não traz o nº do contrato: o vínculo é pelo CNPJ do cliente. Se o cliente tem mais de um contrato renovando no mês, a tela avisa.
-- Cada importação substitui o relatório do mesmo período. Pode ser rodado de novo sem erro.

create table if not exists public.faturamento_servicos_periodos (
  periodo        date primary key check (periodo = date_trunc('month', periodo)::date),   -- 1º dia do mês faturado
  arquivo        text,
  linhas         int not null default 0,
  clientes       int not null default 0,
  valor_total    numeric(14, 2) not null default 0,
  importado_em   timestamptz not null default now(),
  importado_por  uuid
);

create table if not exists public.faturamento_servicos (
  id                bigint generated always as identity primary key,
  periodo           date not null references public.faturamento_servicos_periodos (periodo) on delete cascade,
  cnpj              text not null,
  cliente           text,
  servico           text not null,
  situacao          text,
  quantidade        numeric(14, 4) not null default 1,
  valor_unitario    numeric(14, 2) not null default 0,
  valor_total       numeric(14, 2) not null default 0,
  data_faturamento  date,
  tipo_faturamento  text
);
create index if not exists faturamento_servicos_periodo_cnpj_idx on public.faturamento_servicos (periodo, cnpj);

alter table public.faturamento_servicos_periodos enable row level security;
alter table public.faturamento_servicos          enable row level security;
drop policy if exists fat_serv_periodos_select on public.faturamento_servicos_periodos;
create policy fat_serv_periodos_select on public.faturamento_servicos_periodos for select to authenticated using ((select public.is_member()));
drop policy if exists fat_serv_select on public.faturamento_servicos;
create policy fat_serv_select on public.faturamento_servicos for select to authenticated using ((select public.is_member()));

-- Importa o relatório de UM período (substitui o que já existia para o mês). Todas as datas de faturamento precisam estar no mês informado.
create or replace function public.importar_faturamento_servicos(p_periodo date, p_linhas jsonb, p_arquivo text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_per   date := date_trunc('month', p_periodo)::date;
  v_n     int;
  v_val   numeric;
  v_cli   int;
begin
  if not public.has_role('admin', 'analista') then
    raise exception 'Sem permissão para importar o faturamento por serviço.' using errcode = '42501';
  end if;
  if p_periodo is null then raise exception 'Informe o período (mês faturado) do relatório.'; end if;
  if v_per > date_trunc('month', public.hoje())::date then
    raise exception 'O período % ainda não começou: o relatório deve ser de um mês já faturado.', to_char(v_per, 'MM/YYYY');
  end if;
  if p_linhas is null or jsonb_typeof(p_linhas) <> 'array' or jsonb_array_length(p_linhas) = 0 then
    raise exception 'O relatório de faturamento por serviço está vazio.';
  end if;

  create temporary table if not exists _fs_in (
    cnpj text, cliente text, servico text, situacao text, quantidade numeric, valor_unitario numeric, valor_total numeric, data_faturamento date, tipo_faturamento text
  ) on commit drop;
  truncate _fs_in;
  insert into _fs_in
  select regexp_replace(coalesce(x.cnpj, ''), '\D', '', 'g'), nullif(trim(x.cliente), ''), trim(x.servico), nullif(trim(x.situacao), ''),
         coalesce(x.quantidade, 1), coalesce(x.valor_unitario, 0), coalesce(x.valor_total, 0), x.data_faturamento, nullif(trim(x.tipo_faturamento), '')
    from jsonb_to_recordset(p_linhas) as x(cnpj text, cliente text, servico text, situacao text, quantidade numeric, valor_unitario numeric, valor_total numeric, data_faturamento date, tipo_faturamento text);

  if exists (select 1 from _fs_in where cnpj = '' or servico = '' or servico is null) then
    raise exception 'Há linhas sem CNPJ ou sem descrição do serviço no relatório.';
  end if;
  if exists (select 1 from _fs_in where data_faturamento is null or date_trunc('month', data_faturamento)::date <> v_per) then
    raise exception 'O relatório precisa ser do período % (todas as datas de faturamento no mês). Exporte do Omie só esse mês.', to_char(v_per, 'MM/YYYY');
  end if;

  delete from public.faturamento_servicos where periodo = v_per;
  insert into public.faturamento_servicos_periodos (periodo, arquivo, linhas, clientes, valor_total, importado_em, importado_por)
  select v_per, p_arquivo, count(*), count(distinct cnpj), coalesce(sum(valor_total), 0), now(), auth.uid() from _fs_in
  on conflict (periodo) do update set arquivo = excluded.arquivo, linhas = excluded.linhas, clientes = excluded.clientes,
         valor_total = excluded.valor_total, importado_em = excluded.importado_em, importado_por = excluded.importado_por;
  insert into public.faturamento_servicos (periodo, cnpj, cliente, servico, situacao, quantidade, valor_unitario, valor_total, data_faturamento, tipo_faturamento)
  select v_per, cnpj, cliente, servico, situacao, quantidade, valor_unitario, valor_total, data_faturamento, tipo_faturamento from _fs_in;

  select count(*), coalesce(sum(valor_total), 0), count(distinct cnpj) into v_n, v_val, v_cli from _fs_in;
  return jsonb_build_object('periodo', v_per, 'linhas', v_n, 'clientes', v_cli, 'valor_total', round(v_val, 2));
end $$;

-- Os serviços faturados no período anterior de cada renovação, com o valor reajustado.
drop view if exists public.vw_renovacao_servicos_contrato;
drop view if exists public.vw_renovacao_servicos;

create view public.vw_renovacao_servicos with (security_invoker = true) as
select p.numero_contrato, p.competencia, p.cnpj, p.cliente, s.id as servico_id, s.servico, s.quantidade, s.valor_unitario, s.valor_total,
       s.tipo_faturamento, s.data_faturamento,
       (coalesce(s.tipo_faturamento, '') ~* '^n/?d' or s.servico ~* '^implanta') as pontual,
       p.taxa, p.isento_reajuste,
       case when p.valor_antigo > 0 and p.valor_novo is not null then p.valor_novo / p.valor_antigo end as fator,
       case when (coalesce(s.tipo_faturamento, '') ~* '^n/?d' or s.servico ~* '^implanta') then s.valor_unitario
            when p.valor_antigo > 0 and p.valor_novo is not null then round(s.valor_unitario * p.valor_novo / p.valor_antigo, 2) end as valor_unitario_novo,
       case when (coalesce(s.tipo_faturamento, '') ~* '^n/?d' or s.servico ~* '^implanta') then s.valor_total
            when p.valor_antigo > 0 and p.valor_novo is not null then round(s.quantidade * round(s.valor_unitario * p.valor_novo / p.valor_antigo, 2), 2) end as valor_total_novo,
       count(*) over (partition by p.cnpj, p.competencia, s.id) - 1 as outros_contratos
  from public.vw_renovacao_pipeline p
  join public.faturamento_servicos s
    on s.cnpj = p.cnpj and s.periodo = (p.competencia - interval '1 month')::date
 where coalesce(lower(s.situacao), 'faturado') like 'faturad%';

-- Um registro por contrato em renovação: o que foi faturado no período anterior e se o relatório está importado.
create view public.vw_renovacao_servicos_contrato with (security_invoker = true) as
select p.numero_contrato, p.competencia, p.cnpj, p.cliente, p.valor_antigo, p.valor_novo, p.taxa, p.isento_reajuste, p.status as status_renovacao,
       p.indice, p.vigencia_final_original, p.nova_vigencia,
       (p.competencia - interval '1 month')::date as periodo,
       (m.periodo is not null) as relatorio_importado,
       coalesce(a.qtd, 0) as qtd_servicos,
       coalesce(a.fat_recorrente, 0) as faturado_periodo,
       coalesce(a.fat_novo, 0) as faturado_novo,
       n.n as contratos_no_cnpj,
       case when m.periodo is null then 'sem_relatorio'
            when coalesce(a.qtd, 0) = 0 then 'sem_faturamento'
            when n.n > 1 then 'multi_contrato'
            when abs(coalesce(a.fat_recorrente, 0) - p.valor_antigo) > 1 then 'divergente'
            else 'ok' end as situacao
  from public.vw_renovacao_pipeline p
  left join public.faturamento_servicos_periodos m on m.periodo = (p.competencia - interval '1 month')::date
  left join lateral (
    select count(*) as qtd,
           sum(v.valor_total)      filter (where not v.pontual) as fat_recorrente,
           sum(v.valor_total_novo) filter (where not v.pontual) as fat_novo
      from public.vw_renovacao_servicos v where v.numero_contrato = p.numero_contrato and v.competencia = p.competencia
  ) a on true
  cross join lateral (select count(*) as n from public.vw_renovacao_pipeline q where q.cnpj = p.cnpj and q.competencia = p.competencia) n;

-- Situação do relatório exigido para renovar o mês: o do período anterior.
create or replace function public.fn_renovacao_servicos_status(p_competencia date default public.hoje())
returns jsonb
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp, (date_trunc('month', p_competencia) - interval '1 month')::date as periodo),
  m as (select m.* from public.faturamento_servicos_periodos m, c where m.periodo = c.periodo),
  k as (
    select count(*) as contratos,
           count(*) filter (where situacao = 'ok') as ok,
           count(*) filter (where situacao = 'sem_faturamento') as sem_faturamento,
           count(*) filter (where situacao = 'divergente') as divergentes,
           count(*) filter (where situacao = 'multi_contrato') as multi_contrato,
           coalesce(sum(faturado_periodo), 0) as faturado_atual, coalesce(sum(faturado_novo), 0) as faturado_novo
      from public.vw_renovacao_servicos_contrato v, c where v.competencia = c.comp)
  select jsonb_build_object(
           'competencia', c.comp, 'periodo', c.periodo, 'importado', (select count(*) > 0 from m),
           'arquivo', (select arquivo from m), 'importado_em', (select importado_em from m),
           'linhas', (select linhas from m), 'clientes', (select clientes from m), 'valor_total', (select valor_total from m),
           'contratos', k.contratos, 'ok', k.ok, 'sem_faturamento', k.sem_faturamento, 'divergentes', k.divergentes, 'multi_contrato', k.multi_contrato,
           'faturado_atual', round(k.faturado_atual, 2), 'faturado_novo', round(k.faturado_novo, 2), 'reajuste', round(k.faturado_novo - k.faturado_atual, 2))
    from c, k;
$$;

revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;

notify pgrst, 'reload schema';

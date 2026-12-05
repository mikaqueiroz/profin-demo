-- ProFin — atualização 0136 (Performance de clientes novos: dados da exportação completa em 8 abas). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0136 — Performance de clientes novos: dados para a exportação completa (as 8 abas de “Análise Performance Financeira - Novos Clientes”).
--   • fn_performance_cohort: valor faturado por mês de vida (M0, M1, M2…) de cada cliente novo, contra o MRR do cliente (aba COHORT);
--   • fn_performance_titulos: títulos dos clientes novos no período (aba Base finanças - CR);
--   • fn_performance_contratos_inativos: contratos suspensos e cancelados (aba Cancelados e suspensos);
--   • performance_tickets + performance_tickets_importar: tickets do pipeline de Retenção do HubSpot (aba Tickets pipeline retenção), importados do relatório.
-- Pode ser rodado de novo sem erro.

-- Faturado por mês de vida: Mk = títulos operacionais emitidos no k-ésimo mês desde o cohort (M0 = mês de entrada). A tela divide pelo MRR.
create or replace function public.fn_performance_cohort(p_meses int default 3, p_ref date default public.hoje())
returns table (cnpj text, cliente text, cohort date, mrr numeric, qtd_atrasos int, faturado numeric[])
language sql stable as $$
  with c as (select * from public.fn_performance_novos_clientes(p_meses, p_ref)),
  r as (select date_trunc('month', p_ref)::date as fim)
  select c.cnpj, c.cliente, c.cohort, c.mrr, c.qtd_atrasos,
         (select coalesce(array_agg(coalesce(f.v, 0) order by g.k), '{}'::numeric[])
            from generate_series(0, ((extract(year from r.fim) - extract(year from c.cohort)) * 12 + extract(month from r.fim) - extract(month from c.cohort))::int - 1) g(k)
            left join lateral (
              select sum(t.valor_conta) as v from public.titulos t
               where t.cnpj = c.cnpj
                 and coalesce(t.emissao, t.vencimento) >= (c.cohort + make_interval(months => g.k))::date
                 and coalesce(t.emissao, t.vencimento) <  (c.cohort + make_interval(months => g.k + 1))::date
                 and lower(trim(t.situacao)) not like 'cancelad%' and lower(trim(t.situacao)) not like 'exclu%'
                 and public.fn_categoria_operacional(t.categoria) and not (coalesce(t.conta_corrente, '') ilike '%perda%')) f on true)
    from c cross join r
   order by c.cohort, c.mrr desc, c.cliente
$$;

-- Títulos dos clientes novos que vencem no período analisado (a base do contas a receber da análise).
create or replace function public.fn_performance_titulos(p_meses int default 3, p_ref date default public.hoje())
returns table (situacao text, nota_fiscal text, cliente text, cohort date, vencimento date, ultimo_recebimento date, valor_liquido numeric, categoria text, numero_contrato text)
language sql stable as $$
  with p as (select (date_trunc('month', p_ref) - (greatest(least(p_meses, 24), 1) * interval '1 month'))::date as ini, date_trunc('month', p_ref)::date as fim)
  select t.situacao, t.nota_fiscal, c.cliente, c.cohort, t.vencimento, t.ultimo_recebimento, coalesce(t.valor_liquido, t.valor_conta), t.categoria, t.numero_contrato
    from public.fn_performance_novos_clientes(p_meses, p_ref) c
    join public.titulos t on t.cnpj = c.cnpj
    cross join p
   where t.vencimento >= p.ini and t.vencimento < p.fim
     and lower(trim(t.situacao)) not like 'cancelad%' and lower(trim(t.situacao)) not like 'exclu%'
     and public.fn_categoria_operacional(t.categoria) and not (coalesce(t.conta_corrente, '') ilike '%perda%')
   order by c.cohort, c.cliente, t.vencimento, t.nota_fiscal
$$;

-- Contratos suspensos e cancelados (a aba “Cancelados e suspensos”).
create or replace function public.fn_performance_contratos_inativos()
returns table (situacao text, numero text, cliente text, cnpj text, dia_faturamento int, vigencia_inicial date, vigencia_final date, valor_mensal numeric, tipo_faturamento text, vendedor text, observacoes text)
language sql stable as $$
  select k.situacao, k.numero, coalesce(cl.nome_fantasia, cl.razao_social), k.cnpj, k.dia_faturamento, k.vigencia_inicial, k.vigencia_final, k.valor_mensal, k.tipo_faturamento, k.vendedor, k.observacoes
    from public.contratos k join public.clientes cl on cl.cnpj = k.cnpj
   where k.situacao in ('Suspenso', 'Cancelado')
   order by k.situacao, coalesce(cl.nome_fantasia, cl.razao_social), k.numero
$$;

-- Tickets do pipeline de Retenção (exportados do HubSpot e importados aqui; a importação substitui a anterior).
create table if not exists public.performance_tickets (
  ticket_id       text primary key,
  nome            text not null,
  pipeline        text,
  status          text,
  criado_em       date,
  prioridade      text,
  proprietario    text,
  fonte           text,
  ultima_atividade date,
  importado_em    timestamptz not null default now(),
  importado_por   uuid default auth.uid()
);
alter table public.performance_tickets enable row level security;
drop policy if exists performance_tickets_select on public.performance_tickets;
create policy performance_tickets_select on public.performance_tickets for select to authenticated using ((select public.is_member()));

create or replace function public.performance_tickets_importar(p_linhas jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  if not public.has_role('admin', 'analista', 'cx') then raise exception 'Sem permissão para importar os tickets de retenção.' using errcode = '42501'; end if;
  if p_linhas is null or jsonb_typeof(p_linhas) <> 'array' or jsonb_array_length(p_linhas) = 0 then raise exception 'Nenhum ticket para importar.'; end if;
  delete from public.performance_tickets where true;
  insert into public.performance_tickets (ticket_id, nome, pipeline, status, criado_em, prioridade, proprietario, fonte, ultima_atividade)
  select x.ticket_id, coalesce(x.nome, ''), x.pipeline, x.status, x.criado_em, x.prioridade, x.proprietario, x.fonte, x.ultima_atividade
    from jsonb_to_recordset(p_linhas) as x(ticket_id text, nome text, pipeline text, status text, criado_em date, prioridade text, proprietario text, fonte text, ultima_atividade date)
   where nullif(trim(coalesce(x.ticket_id, '')), '') is not null
  on conflict (ticket_id) do nothing;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

grant execute on function public.fn_performance_cohort(int, date), public.fn_performance_titulos(int, date), public.fn_performance_contratos_inativos(), public.performance_tickets_importar(jsonb) to authenticated;

notify pgrst, 'reload schema';
select public.registrar_versao(136, 'performance_exportacao_completa');

-- ProFin — atualização 0045 (performance financeira dos clientes novos: atrasos, radar do analista e risco de churn). Para bancos que JÁ rodaram 0044. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0045 — Performance financeira dos clientes novos (Financeiro + CX): retenção + pagamentos assíduos.
-- Objetivo: antecipar ações internas com os clientes que entraram nos últimos 3 ou 6 meses e não performaram como esperado no financeiro:
--   • atrasos recorrentes (mais de 1 vez e com atraso acima de 5 dias; em análises de 6 meses ou mais, 3 atrasos);
--   • cancelamento/suspensão com menos de 12 meses de contrato.
-- Parte GERADA PELO SISTEMA (antes feita por IA a partir do Contas a Receber do Omie + Cohort): cohort de entrada, atrasos, valor em aberto, status dos
-- títulos, média de dias em atraso e situação do contrato. Parte do ANALISTA (radar para atuação e saídas): HS (health score do Opslog), risco financeiro
-- (CENPROT / pesquisa de crédito), ciclo de vida (Onboarding do HubSpot), motivo da inadimplência, responsável, ação recomendada e se a ação foi praticada.
-- O risco de churn é calculado (síntese de risco financeiro × HS):
--   risco financeiro Baixo ou Médio → HS > 50% = Baixo; senão Médio · risco financeiro Alto e HS < 50% = Alto · demais casos: em branco.
-- Cliente com HS abaixo de 50% é risco sintético de churn: o Financeiro não aciona o cliente sem alinhar antes com o CX.
-- Cohort = mês do primeiro contrato do CNPJ (vigência inicial mais antiga). Pode ser rodado de novo sem erro.

create table if not exists public.performance_clientes (
  cnpj              text primary key references public.clientes (cnpj),
  hs                numeric(5, 2) check (hs is null or hs between 0 and 100),   -- health score em %
  risco_financeiro  text check (risco_financeiro is null or risco_financeiro in ('Baixo', 'Médio', 'Alto')),
  ciclo_vida        text check (ciclo_vida is null or ciclo_vida in ('Implantação', 'Sucesso do Cliente')),
  motivo            text,
  responsavel       text check (responsavel is null or responsavel in ('financeiro', 'CX', 'financeiro + CX')),
  acao_recomendada  text,
  acao_praticada    boolean not null default false,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  updated_by        uuid
);
alter table public.performance_clientes enable row level security;
drop policy if exists performance_select on public.performance_clientes;
create policy performance_select on public.performance_clientes for select to authenticated using ((select public.is_member()));
drop policy if exists performance_insert on public.performance_clientes;
create policy performance_insert on public.performance_clientes for insert to authenticated with check ((select public.has_role('admin', 'analista', 'cx')));
drop policy if exists performance_update on public.performance_clientes;
create policy performance_update on public.performance_clientes for update to authenticated using ((select public.has_role('admin', 'analista', 'cx'))) with check ((select public.has_role('admin', 'analista', 'cx')));
drop policy if exists performance_delete on public.performance_clientes;
create policy performance_delete on public.performance_clientes for delete to authenticated using ((select public.has_role('admin')));
drop trigger if exists trg_updated_performance on public.performance_clientes;
create trigger trg_updated_performance before update on public.performance_clientes for each row execute function public.set_updated();
drop trigger if exists trg_audit_performance on public.performance_clientes;
create trigger trg_audit_performance after insert or update or delete on public.performance_clientes for each row execute function public.audit_trigger('cnpj');

-- Risco de churn sintético (regra do Financeiro): risco financeiro × HS.
create or replace function public.fn_risco_churn(p_risco_financeiro text, p_hs numeric) returns text
language sql immutable as $$
  select case
           when p_risco_financeiro is null or p_hs is null then null
           when p_risco_financeiro in ('Baixo', 'Médio') then case when p_hs > 50 then 'Baixo' else 'Médio' end
           when p_risco_financeiro = 'Alto' and p_hs < 50 then 'Alto'
         end
$$;

-- Clientes novos do período (últimos p_meses meses fechados antes do mês de p_ref) com os atrasos e os campos do analista.
create or replace function public.fn_performance_novos_clientes(p_meses int default 3, p_ref date default public.hoje())
returns table (
  cnpj text, cliente text, cohort date, mrr numeric, situacao_contrato text, cancelou_antes_12m boolean,
  qtd_titulos int, qtd_atrasos int, atrasos_acima_5d int, media_dias_atraso numeric, maior_atraso int,
  qtd_aberto int, valor_aberto numeric, status_titulos text, critico boolean,
  hs numeric, risco_financeiro text, ciclo_vida text, risco_churn text, motivo text, responsavel text, acao_recomendada text, acao_praticada boolean,
  alinhar_cx boolean, responsavel_sugerido text, acao_sugerida text, atualizado_em timestamptz
)
language sql stable as $$
  with p as (
    select greatest(least(p_meses, 24), 1) as n,
           (date_trunc('month', p_ref) - (greatest(least(p_meses, 24), 1) * interval '1 month'))::date as ini,
           date_trunc('month', p_ref)::date as fim
  ),
  novos as (
    select r.cnpj, r.nome, r.mrr, r.situacao_contrato, date_trunc('month', r.cliente_desde)::date as cohort, r.cliente_desde
      from public.vw_clientes_resumo r, p
     where r.cliente_desde >= p.ini and r.cliente_desde < p.fim
  ),
  tit as (
    select n.cnpj,
           case when lower(trim(t.situacao)) in ('recebido', 'liquidado') and t.ultimo_recebimento is not null then greatest(t.ultimo_recebimento - t.vencimento, 0)
                when (lower(trim(t.situacao)) like 'atrasad%' or lower(trim(t.situacao)) like 'a vencer%' or lower(trim(t.situacao)) like 'vence hoje%'
                      or lower(trim(t.situacao)) like 'recebido parcialmente%') and t.valor_a_receber > 0 and t.vencimento < public.hoje() then public.hoje() - t.vencimento
                else 0 end as dias,
           (lower(trim(t.situacao)) like 'atrasad%' or lower(trim(t.situacao)) like 'a vencer%' or lower(trim(t.situacao)) like 'vence hoje%'
              or lower(trim(t.situacao)) like 'recebido parcialmente%') and t.valor_a_receber > 0 and t.vencimento < public.hoje() as aberto_vencido,
           t.valor_a_receber
      from novos n
      join public.titulos t on t.cnpj = n.cnpj, p
     where t.vencimento >= p.ini and t.vencimento < p.fim
       and lower(trim(t.situacao)) not like 'cancelad%' and lower(trim(t.situacao)) not like 'exclu%'
       and public.fn_categoria_operacional(t.categoria)
       and not (coalesce(t.conta_corrente, '') ilike '%perda%')
  ),
  agg as (
    select cnpj, count(*) as qtd_titulos,
           count(*) filter (where dias >= 1) as qtd_atrasos,
           count(*) filter (where dias > 5) as atrasos_acima_5d,
           round(avg(dias) filter (where dias >= 1), 1) as media_dias,
           max(dias) as maior_atraso,
           count(*) filter (where aberto_vencido) as qtd_aberto,
           coalesce(sum(valor_a_receber) filter (where aberto_vencido), 0) as valor_aberto
      from tit group by cnpj
  )
  select n.cnpj, n.nome, n.cohort, n.mrr, n.situacao_contrato,
         (n.situacao_contrato = 'Cancelado' and public.hoje() < (n.cliente_desde + interval '12 months')::date) as cancelou_antes_12m,
         coalesce(a.qtd_titulos, 0)::int, coalesce(a.qtd_atrasos, 0)::int, coalesce(a.atrasos_acima_5d, 0)::int, a.media_dias, coalesce(a.maior_atraso, 0)::int,
         coalesce(a.qtd_aberto, 0)::int, coalesce(a.valor_aberto, 0),
         case when coalesce(a.qtd_atrasos, 0) = 0 then null
              when a.qtd_aberto > 0 then a.qtd_aberto || ' título(s) permanecem em aberto'
              else 'Todos os títulos foram pagos (com atraso)' end,
         (coalesce(a.atrasos_acima_5d, 0) >= case when p.n >= 6 then 3 else 2 end) as critico,
         pc.hs, pc.risco_financeiro, pc.ciclo_vida, public.fn_risco_churn(pc.risco_financeiro, pc.hs), pc.motivo, pc.responsavel, pc.acao_recomendada, coalesce(pc.acao_praticada, false),
         (pc.hs is not null and pc.hs < 50),
         case when pc.hs is not null and pc.hs < 50 then 'CX'
              when public.fn_risco_churn(pc.risco_financeiro, pc.hs) = 'Alto' then 'financeiro + CX'
              when pc.hs is not null then 'financeiro' end,
         case when pc.hs is not null and pc.hs < 50 then 'Cobertura e Engajamento (alinhar com o CX antes de acionar)'
              when public.fn_risco_churn(pc.risco_financeiro, pc.hs) = 'Alto' then 'Ações em andamento (retenção + negociação)'
              when pc.hs is not null then 'Alinhamento direto com o cliente' end,
         pc.updated_at
    from novos n
    cross join p
    left join agg a on a.cnpj = n.cnpj
    left join public.performance_clientes pc on pc.cnpj = n.cnpj
   order by (coalesce(a.atrasos_acima_5d, 0) >= case when p.n >= 6 then 3 else 2 end) desc, coalesce(a.qtd_atrasos, 0) desc, coalesce(a.valor_aberto, 0) desc, n.nome
$$;

-- Indicadores do topo (o dashboard da planilha).
create or replace function public.fn_performance_resumo(p_meses int default 3, p_ref date default public.hoje())
returns jsonb
language sql stable as $$
  with p as (select greatest(least(p_meses, 24), 1) as n,
                    (date_trunc('month', p_ref) - (greatest(least(p_meses, 24), 1) * interval '1 month'))::date as ini,
                    date_trunc('month', p_ref)::date as fim),
  c as (select * from public.fn_performance_novos_clientes(p_meses, p_ref))
  select jsonb_build_object(
    'meses', p.n, 'inicio', p.ini, 'fim', (p.fim - 1), 'minimo_atrasos', case when p.n >= 6 then 3 else 2 end,
    'novos', (select count(*) from c),
    'cancelados', (select count(*) from c where situacao_contrato = 'Cancelado'),
    'suspensos', (select count(*) from c where situacao_contrato = 'Suspenso'),
    'com_atraso', (select count(*) from c where qtd_atrasos > 0),
    'criticos', (select count(*) from c where critico),
    'valor_aberto', (select coalesce(sum(valor_aberto), 0) from c),
    'taxa_inadimplencia', (select case when count(*) > 0 then round(count(*) filter (where qtd_atrasos > 0)::numeric / count(*), 4) end from c),
    'com_hs', (select count(*) from c where hs is not null),
    'hs_baixo', (select count(*) from c where hs is not null and hs < 50),
    'pct_hs_baixo', (select case when count(*) filter (where hs is not null) > 0 then round(count(*) filter (where hs < 50)::numeric / count(*) filter (where hs is not null), 4) end from c),
    'risco_churn', (select jsonb_build_object('Alto', count(*) filter (where risco_churn = 'Alto'), 'Médio', count(*) filter (where risco_churn = 'Médio'), 'Baixo', count(*) filter (where risco_churn = 'Baixo')) from c),
    'risco_financeiro', (select jsonb_build_object('Alto', count(*) filter (where risco_financeiro = 'Alto'), 'Médio', count(*) filter (where risco_financeiro = 'Médio'), 'Baixo', count(*) filter (where risco_financeiro = 'Baixo')) from c),
    'analisados', (select count(*) from c where risco_financeiro is not null),
    'acoes_pendentes', (select count(*) from c where (critico or risco_churn = 'Alto') and not acao_praticada),
    'cohorts', (select coalesce(jsonb_agg(jsonb_build_object('cohort', cohort, 'novos', n, 'com_atraso', ca, 'criticos', cr, 'mrr', mrr) order by cohort), '[]'::jsonb)
                  from (select cohort, count(*) as n, count(*) filter (where qtd_atrasos > 0) as ca, count(*) filter (where critico) as cr, round(sum(c.mrr), 2) as mrr from c group by cohort) q))
    from p;
$$;

revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;

notify pgrst, 'reload schema';

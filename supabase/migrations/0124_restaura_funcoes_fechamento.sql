-- ProFin 0124 — Restaura as funções do fechamento que a produção estava usando em versão antiga.
-- Na produção, fn_fechamento_indicadores não chamava fn_fechamento_calculo (versão da 0024 no lugar do wrapper da 0025): o fechamento ignorava as correções do cálculo
-- (RJ por cliente, regra do vencido) e o “Atualizar indicadores corrigidos” não mudava a Recuperação Judicial nem a taxa sem RJ.
-- Recria as versões vigentes de fn_fechamento_indicadores, fn_fechamento_fonte, fn_fechamento_mes, fn_fechamento_serie e fn_fechamento_matriz.
-- Pode ser rodado de novo sem erro.

-- Indicadores de um mês, calculados agora.
create or replace function public.fn_fechamento_indicadores(p_competencia date default public.hoje()) returns jsonb
language sql stable as $$
  select c.indicadores from public.fn_fechamento_calculo(p_competencia, p_competencia) c
   where c.competencia = date_trunc('month', p_competencia)::date
$$;

-- O que vale para a competência: o fechamento gravado ou o cálculo, com a "fonte" do número.
create or replace function public.fn_fechamento_fonte(p_competencia date, p_calculado jsonb) returns jsonb
language sql stable as $$
  select case
           when si.indicadores -> 'fechamento' is not null then (si.indicadores -> 'fechamento') || jsonb_build_object('fonte', 'fechado')
           else p_calculado || jsonb_build_object('fonte',
                  case when si.competencia is not null                                         then 'fechado_sem_detalhe'
                       when date_trunc('month', p_competencia)::date = date_trunc('month', public.hoje())::date then 'parcial'
                       else 'reconstruido' end)
         end
    from (select 1) x
    left join public.snapshot_indicadores si on si.competencia = date_trunc('month', p_competencia)::date
$$;

create or replace function public.fn_fechamento_mes(p_competencia date default public.hoje()) returns jsonb
language sql stable as $$
  select public.fn_fechamento_fonte(p_competencia, public.fn_fechamento_indicadores(p_competencia))
$$;

-- Série dos últimos p_meses (do mais antigo ao mais recente) terminando em p_ate.
create or replace function public.fn_fechamento_serie(p_ate date default public.hoje(), p_meses int default 12) returns jsonb
language sql stable as $$
  select coalesce(jsonb_agg(public.fn_fechamento_fonte(c.competencia, c.indicadores) order by c.competencia), '[]'::jsonb)
    from public.fn_fechamento_calculo(
           (date_trunc('month', p_ate) - (greatest(least(p_meses, 36), 1) - 1) * interval '1 month')::date, p_ate) c
$$;

-- Matriz no formato da planilha (versão da 0042: mês fechado vale o que foi gravado)
create or replace function public.fn_fechamento_matriz(p_ate date default public.hoje(), p_meses int default 20) returns jsonb
language sql stable as $$
  with p as (select date_trunc('month', p_ate)::date as ate, greatest(least(p_meses, 36), 1) as n),
  f as (
    select c.competencia as m, public.fn_fechamento_fonte(c.competencia, c.indicadores) as j
      from p, public.fn_fechamento_calculo((p.ate - ((p.n + 10) * interval '1 month'))::date, p.ate) c
  ),
  g as (
    select m, j,
           sum((j ->> 'previsao_recebimento')::numeric) over (order by m rows between 11 preceding and current row) as prev12,
           count(*) over (order by m rows between 11 preceding and current row) as n12
      from f
  )
  select coalesce(jsonb_agg(
    g.j || jsonb_build_object(
      'previsao_12m', coalesce((g.j ->> 'previsao_12m')::numeric, case when g.n12 = 12 then round(g.prev12, 2) end),
      'pct_anual',    coalesce((g.j ->> 'pct_anual')::numeric, case when g.n12 = 12 and g.prev12 > 0 then round((g.j ->> 'saldo_inadimplencia_acumulado')::numeric / g.prev12, 6) end),
      'pct_acima_30', (select case when sum((x ->> 'valor')::numeric) > 0
                                   then round(sum((x ->> 'valor')::numeric) filter (where t.ord >= 5) / sum((x ->> 'valor')::numeric), 6) end
                         from jsonb_array_elements(g.j -> 'atraso_faixas') with ordinality as t(x, ord)),
      'metas', jsonb_build_object('anual', public.param('meta_pct_anual'), 'mensal', public.param('meta_pct_mensal'),
                                  'taxa', public.param('meta_pct_taxa'), 'margem', public.param('meta_alerta_margem')),
      'semaforo', case when g.j ->> 'fonte' = 'parcial' then '{}'::jsonb else jsonb_build_object(
          'pct_anual',                 public.fn_semaforo_meta(coalesce((g.j ->> 'pct_anual')::numeric, case when g.n12 = 12 and g.prev12 > 0 then (g.j ->> 'saldo_inadimplencia_acumulado')::numeric / g.prev12 end), public.param('meta_pct_anual'), public.param('meta_alerta_margem')),
          'pct_inadimplencia_mes',     public.fn_semaforo_meta((g.j ->> 'pct_inadimplencia_mes')::numeric, public.param('meta_pct_mensal'), public.param('meta_alerta_margem')),
          'taxa_inadimplencia',        public.fn_semaforo_meta((g.j ->> 'taxa_inadimplencia')::numeric, public.param('meta_pct_taxa'), public.param('meta_alerta_margem')),
          'taxa_inadimplencia_sem_rj', public.fn_semaforo_meta((g.j ->> 'taxa_inadimplencia_sem_rj')::numeric, public.param('meta_pct_taxa'), public.param('meta_alerta_margem'))) end,
      'indices',      coalesce((select jsonb_object_agg(i.indice, i.taxa) from public.indices_correcao i where i.competencia = g.m), '{}'::jsonb),
      'renovacao',    (select case when r.total > 0 then jsonb_build_object(
                                 'elegiveis', r.total, 'renovados', r.renovados,
                                 'taxa', round(r.renovados::numeric / r.total, 6),
                                 'valor_original', round(r.valor_antigo_renovado, 2), 'valor_novo', round(r.valor_novo_renovado, 2),
                                 'reajuste', round(r.valor_novo_renovado - r.valor_antigo_renovado, 2),
                                 'meta', public.param('renovacao_meta_reajuste'),
                                 'linha_meta', round((r.valor_novo_renovado - r.valor_antigo_renovado) / nullif(public.param('renovacao_meta_reajuste'), 0), 6)) end
                         from public.fn_renovacao_resumo(g.m) r),
      'perda_ganho',  (select jsonb_build_object('qtd', x.qtd, 'valor_mensal', round(x.valor_mensal, 2), 'ganho', round(x.ganho_perdido, 2), 'sem_taxa', x.sem_taxa)
                         from public.fn_renovacao_perda_ganho(g.m) x)
    ) || case when g.j ->> 'fonte' = 'parcial' then jsonb_build_object(
          'previsao_12m', null, 'pct_anual', null, 'pct_recebimento', null, 'pct_recebimento_atraso', null, 'pct_inadimplencia_mes', null,
          'taxa_inadimplencia', null, 'taxa_inadimplencia_sem_rj', null, 'pct_acima_30', null) else '{}'::jsonb end order by g.m), '[]'::jsonb)
    from g, p
   where g.m > p.ate - (p.n * interval '1 month')
$$;

grant execute on function public.fn_fechamento_indicadores(date) to authenticated;
grant execute on function public.fn_fechamento_fonte(date, jsonb) to authenticated;
grant execute on function public.fn_fechamento_mes(date) to authenticated;
grant execute on function public.fn_fechamento_serie(date, int) to authenticated;
grant execute on function public.fn_fechamento_matriz(date, int) to authenticated;

notify pgrst, 'reload schema';
select public.registrar_versao(124, 'restaura_funcoes_do_fechamento');

-- ProFin — atualização 0042 (fechamento mensal: meses congelados com os valores da planilha). Para bancos que JÁ rodaram 0041. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo. Depois, rode supabase/historico/42_congelar_fechamento_planilha.sql.

-- ProFin 0042 — Fechamento mensal: meses congelados com os valores da planilha.
-- Um fechamento gravado pode trazer previsao_12m ("Recebidos Acumulado") e pct_anual prontos, como a planilha os guarda; a matriz usa esses
-- valores no lugar do cálculo (que só vale quando há 12 meses de histórico no sistema). Meses sem esses campos seguem calculados como antes.
-- Depois desta atualização, rode supabase/historico/42_congelar_fechamento_planilha.sql para gravar os meses antigos (dez/24 a set/26) com os números da planilha.
-- Pode ser rodado de novo sem erro.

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

revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;

notify pgrst, 'reload schema';

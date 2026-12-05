-- ProFin — atualização 0026 (semáforo das metas na matriz do fechamento). Para bancos que JÁ rodaram 0025. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0026 — Semáforo das metas na matriz do fechamento: % Anual, % Mensal e % Taxa de Inadimplência (e a taxa sem RJ) em verde, amarelo ou vermelho.
--
-- Cada percentual é comparado com a META em reais do indicador que ele representa (Configurações → Parâmetros → Metas):
--   % Anual                   ↔ saldo de inadimplência acumulado  × meta_inadimplencia_total
--   % Mensal                  ↔ inadimplência do mês              × meta_inadimplencia_mes
--   % Taxa de Inadimplência   ↔ inadimplência de 30 a 180 dias    × meta_inadimplencia_30_180 (a taxa sem RJ usa o valor sem recuperação judicial)
-- Verde: abaixo de (1 − margem) da meta. Amarelo: muito perto da meta (de (1 − margem) até a meta). Vermelho: acima da meta.
-- A margem é o parâmetro meta_alerta_margem (padrão 10%).

insert into public.parametros (chave, valor, descricao, grupo, vigente_desde) values
  ('meta_alerta_margem', 0.10, 'Metas: faixa de alerta (amarelo) abaixo da meta, em fração da meta. 0,10 = amarelo de 90% até 100% da meta', 'metas', date '2000-01-01')
on conflict do nothing;

create or replace function public.fn_semaforo_meta(p_valor numeric, p_meta numeric, p_margem numeric default 0.10) returns text
language sql immutable as $$
  select case when p_valor is null or p_meta is null or p_meta <= 0 then null
              when p_valor > p_meta                                   then 'vermelho'
              when p_valor >= p_meta * (1 - coalesce(p_margem, 0.10)) then 'amarelo'
              else 'verde' end
$$;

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
      'previsao_12m', case when g.n12 = 12 then round(g.prev12, 2) end,
      'pct_anual',    case when g.n12 = 12 and g.prev12 > 0 then round((g.j ->> 'saldo_inadimplencia_acumulado')::numeric / g.prev12, 6) end,
      'pct_acima_30', (select case when sum((x ->> 'valor')::numeric) > 0
                                   then round(sum((x ->> 'valor')::numeric) filter (where t.ord >= 5) / sum((x ->> 'valor')::numeric), 6) end
                         from jsonb_array_elements(g.j -> 'atraso_faixas') with ordinality as t(x, ord)),
      'metas', jsonb_build_object('total', public.param('meta_inadimplencia_total'), 'mes', public.param('meta_inadimplencia_mes'),
                                  'a30', public.param('meta_inadimplencia_30_180'), 'margem', public.param('meta_alerta_margem')),
      'semaforo', jsonb_build_object(
          'pct_anual',                 public.fn_semaforo_meta((g.j ->> 'saldo_inadimplencia_acumulado')::numeric, public.param('meta_inadimplencia_total'), public.param('meta_alerta_margem')),
          'pct_inadimplencia_mes',     public.fn_semaforo_meta((g.j ->> 'saldo_inadimplencia_mes')::numeric, public.param('meta_inadimplencia_mes'), public.param('meta_alerta_margem')),
          'taxa_inadimplencia',        public.fn_semaforo_meta((g.j ->> 'saldo_30_180')::numeric, public.param('meta_inadimplencia_30_180'), public.param('meta_alerta_margem')),
          'taxa_inadimplencia_sem_rj', public.fn_semaforo_meta(((g.j ->> 'taxa_inadimplencia_sem_rj')::numeric) * ((g.j ->> 'previsao_recebimento')::numeric), public.param('meta_inadimplencia_30_180'), public.param('meta_alerta_margem'))),
      'indices',      coalesce((select jsonb_object_agg(i.indice, i.taxa) from public.indices_correcao i where i.competencia = g.m), '{}'::jsonb),
      'renovacao',    (select case when r.total > 0 then jsonb_build_object(
                                 'elegiveis', r.total, 'renovados', r.renovados,
                                 'taxa', round(r.renovados::numeric / r.total, 6),
                                 'valor_original', round(r.valor_antigo_renovado, 2), 'valor_novo', round(r.valor_novo_renovado, 2),
                                 'reajuste', round(r.valor_novo_renovado - r.valor_antigo_renovado, 2),
                                 'meta', public.param('renovacao_meta_reajuste'),
                                 'linha_meta', round((r.valor_novo_renovado - r.valor_antigo_renovado) / nullif(public.param('renovacao_meta_reajuste'), 0), 6)) end
                         from public.fn_renovacao_resumo(g.m) r)
    ) order by g.m), '[]'::jsonb)
    from g, p
   where g.m > p.ate - (p.n * interval '1 month')
$$;

revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;

-- ProFin — atualização 0023 (fechamento no formato da planilha: matriz mensal com indicadores, segmentação, índices e renovação). Para bancos que JÁ rodaram 0022. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0023 — Fechamento no formato da planilha: matriz mensal completa (indicadores, segmentação de recebimento, índices e renovação).
--
-- fn_fechamento_matriz devolve, para os últimos p_meses meses, tudo o que a planilha "Fechamento Mensal" mostra por coluna:
--   • os indicadores do mês (fn_fechamento_mes: fechado ou calculado agora);
--   • Recebidos Acumulado (soma da previsão dos últimos 12 meses) e % Anual (saldo de inadimplência acumulado ÷ esse acumulado);
--   • % do recebimento em atraso acima de 30 dias (linha de percentual da segmentação de recebimento);
--   • índices de correção (IGP-M, IPCA, INPC, IPC) cadastrados na renovação de contratos;
--   • renovação: contratos elegíveis e renovados, taxa, valor original e novo, reajuste realizado, meta e % da meta.
-- A meta mensal de reajuste é o parâmetro renovacao_meta_reajuste (padrão R$ 3.000, igual à planilha).

insert into public.parametros (chave, valor, descricao, grupo, vigente_desde) values
  ('renovacao_meta_reajuste', 3000, 'Fechamento: meta mensal de reajuste realizado nas renovações de contratos (R$)', 'renovacao', date '2000-01-01')
on conflict do nothing;

create or replace function public.fn_fechamento_matriz(p_ate date default public.hoje(), p_meses int default 20) returns jsonb
language sql stable as $$
  with p as (select date_trunc('month', p_ate)::date as ate, greatest(least(p_meses, 36), 1) as n),
  meses as (select (p.ate - (k * interval '1 month'))::date as m from p, generate_series(0, (select n from p) + 10) k),
  f as (select m, public.fn_fechamento_mes(m) as j from meses),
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

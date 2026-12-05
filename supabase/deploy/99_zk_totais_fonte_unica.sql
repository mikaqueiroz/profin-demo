-- ProFin — atualização 0138 (Totais das telas calculados no banco: Pipeline, Cartório, Perdas e Score). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0138 — Totais das telas calculados no banco (fonte única de verdade).
--   Até aqui Pipeline, Cartório, Perdas e Score somavam valores no navegador, em paralelo aos KPIs do Dashboard e da PDD.
--   Cada tela passa a ler o total de uma view; os números ficam conciliáveis por teste (scripts/test-sql.mjs).
--   • vw_pipeline_totais : cobrança (sem recuperação judicial), recuperação judicial e total (= KPI "inadimplência total").
--   • vw_cartorio_totais : enviados, protesto, valor em aberto e perdas do cartório.
--   • vw_perdas_totais   : total das perdas, do ano corrente e das ainda sem mês de baixa.
--   • vw_score_totais    : clientes, valor vencido e MRR por faixa de risco (score gravado em score_atual).
-- Score: o Pipeline mostra a faixa AO VIVO (vw_score_calc); Score e Dashboard leem score_atual (gravado a cada importação,
-- no cron e no fechamento). Registrar cartório muda o ao vivo na hora e o gravado no próximo recálculo. É de propósito.
-- Pode ser rodado de novo sem erro.

create or replace view public.vw_pipeline_totais with (security_invoker = true) as
select
  coalesce(sum(p.valor_vencido)    filter (where not p.recuperacao_judicial), 0)::numeric as valor_cobranca,
  coalesce(sum(p.total_atualizado) filter (where not p.recuperacao_judicial), 0)::numeric as total_atualizado_cobranca,
  (count(*) filter (where not p.recuperacao_judicial))::int                              as clientes_cobranca,
  coalesce(sum(p.valor_vencido)    filter (where p.status_trabalho = 'em_contato' and not p.recuperacao_judicial), 0)::numeric as valor_aguardando_retorno,
  coalesce(sum(p.valor_vencido)    filter (where p.recuperacao_judicial), 0)::numeric      as valor_recuperacao_judicial,
  (count(*) filter (where p.recuperacao_judicial))::int                                  as clientes_recuperacao_judicial,
  coalesce(sum(p.valor_vencido), 0)::numeric                                             as valor_total
from public.vw_pipeline_clientes p;

create or replace view public.vw_cartorio_totais with (security_invoker = true) as
select
  count(*)::int                                                                            as enviados,
  (count(*) filter (where c.protestado_sustado = 'protestado'))::int                       as protestados,
  (count(*) filter (where c.protestado_sustado = 'sustado'))::int                          as sustados,
  coalesce(sum(c.valor_a_receber) filter (where not c.titulo_pago and not c.lancado_perda), 0)::numeric as valor_em_aberto,
  (count(*) filter (where c.acao = 'emitir_carta'))::int                                   as emitir_carta,
  (count(*) filter (where c.acao = 'confirmar_cancelamento'))::int                         as confirmar_cancelamento,
  (count(*) filter (where c.lancado_perda))::int                                           as perdas,
  coalesce(sum(c.perda_valor) filter (where c.lancado_perda), 0)::numeric                  as perdas_valor
from public.vw_cartorio c;

create or replace view public.vw_perdas_totais with (security_invoker = true) as
select
  coalesce(sum(p.valor), 0)::numeric                                                                        as total,
  coalesce(sum(p.valor) filter (where extract(year from p.mes_baixa) = extract(year from public.hoje())), 0)::numeric as ano,
  (count(*) filter (where p.mes_baixa is null))::int                                                        as sem_mes_qtd,
  coalesce(sum(p.valor) filter (where p.mes_baixa is null), 0)::numeric                                     as sem_mes_valor
from public.vw_perdas p;

create or replace view public.vw_score_totais with (security_invoker = true) as
select s.faixa,
       count(*)::int                                          as clientes,
       coalesce(sum(p.valor_vencido), 0)::numeric             as valor_vencido,
       coalesce(sum(r.mrr), 0)::numeric                       as mrr
  from public.score_atual s
  left join public.vw_pipeline_clientes p on p.cnpj = s.cnpj
  left join public.vw_clientes_resumo  r on r.cnpj = s.cnpj
 group by s.faixa;

grant select on public.vw_pipeline_totais, public.vw_cartorio_totais, public.vw_perdas_totais, public.vw_score_totais to authenticated;

notify pgrst, 'reload schema';
select public.registrar_versao(138, 'totais_fonte_unica');

-- ProFin — atualização 0025 (fechamento rápido: corrige o erro de tempo limite da tela de Fechamento). Para bancos que JÁ rodaram 0024. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0025 — Fechamento rápido: o cálculo mensal passa a ser feito de uma vez para todos os meses (em vez de refazer uma consulta
-- completa por mês). A matriz de 20 meses estourava o tempo limite do Supabase ("canceling statement due to statement timeout").
--
-- fn_fechamento_calculo(p_de, p_ate) calcula os indicadores de todos os meses do intervalo em poucas passagens pelos títulos.
-- fn_fechamento_indicadores, fn_fechamento_mes, fn_fechamento_serie e fn_fechamento_matriz passam a usá-la. As regras são as mesmas
-- da 0020/0022/0024; só mudou a forma de calcular. A contagem de NFs canceladas ignora os registros genéricos de origem "omie" (0024).

create index if not exists ix_titulos_ultimo_receb on public.titulos (ultimo_recebimento) where ultimo_recebimento is not null;

create or replace function public.fn_fechamento_calculo(p_de date, p_ate date)
returns table (competencia date, indicadores jsonb)
language sql stable as $$
  with
  p as (
    select date_trunc('month', least(p_de, p_ate))::date    as de,
           date_trunc('month', greatest(p_de, p_ate))::date as ate,
           date_trunc('month', public.hoje())::date         as atual
  ),
  -- um mês antes do primeiro entra só para a "recuperação de inadimplência" (saldo do mês anterior)
  mm as (
    select d::date as m,
           least(((d + interval '1 month')::date - 1), public.hoje())                         as fim,
           least(least(((d + interval '1 month')::date - 1), public.hoje()) + 1, public.hoje()) as corte
      from p, generate_series(p.de - interval '1 month', p.ate, interval '1 month') d
  ),
  tit as materialized (
    select t.vencimento, t.ultimo_recebimento as rec, lower(trim(t.situacao)) as sit, t.valor_conta, t.valor_a_receber,
           (coalesce(t.conta_corrente, '') ilike 'recupera%judicial%') as rj
      from public.titulos t
     where lower(t.situacao) not like '%cancelad%' and public.fn_categoria_operacional(t.categoria)
  ),
  -- posição dos vencidos ao fim de cada mês (mês corrente: hoje)
  sv as (
    select mm.m,
           coalesce(sum(s.saldo), 0)                                                                    as acum,
           coalesce(sum(s.saldo) filter (where s.vencimento >= mm.m), 0)                                as mes,
           coalesce(sum(s.saldo) filter (where mm.corte - s.vencimento between 30 and 180), 0)         as a30,
           count(s.saldo)::int                                                                          as qtd,
           coalesce(sum(s.saldo) filter (where s.rj), 0)                                                as rjt,
           coalesce(sum(s.saldo) filter (where s.rj and mm.corte - s.vencimento between 30 and 180), 0) as rj30
      from mm
      left join lateral (
        select t.vencimento, t.rj, case when t.sit = 'recebido' then t.valor_conta else t.valor_a_receber end as saldo
          from tit t
         where t.vencimento < mm.corte
           and case when t.sit = 'recebido' then t.rec is not null and t.rec > mm.fim
                    else (t.sit like 'atrasad%' or t.sit like 'recebido parcialmente%') and t.valor_a_receber > 0 end
      ) s on true
     group by mm.m
  ),
  -- recebimentos por mês do último recebimento
  rc as (
    select date_trunc('month', x.ultimo_recebimento)::date as m,
           coalesce(sum(x.v) filter (where x.op), 0)                                                    as bruto,
           coalesce(sum(x.v) filter (where x.perda), 0)                                                 as perda_omie,
           coalesce(sum(x.juros), 0)                                                                    as juros,
           coalesce(sum(x.v) filter (where x.op and not x.perda and x.dias between 1 and 5), 0)         as f1,
           coalesce(sum(x.v) filter (where x.op and not x.perda and x.dias between 6 and 10), 0)        as f2,
           coalesce(sum(x.v) filter (where x.op and not x.perda and x.dias between 11 and 15), 0)       as f3,
           coalesce(sum(x.v) filter (where x.op and not x.perda and x.dias between 16 and 30), 0)       as f4,
           coalesce(sum(x.v) filter (where x.op and not x.perda and x.dias between 31 and 60), 0)       as f5,
           coalesce(sum(x.v) filter (where x.op and not x.perda and x.dias between 61 and 90), 0)       as f6,
           coalesce(sum(x.v) filter (where x.op and not x.perda and x.dias >= 91), 0)                   as f7
      from (select t.ultimo_recebimento, coalesce(t.valor_recebido, t.valor_conta) as v, t.juros_multa as juros,
                   public.fn_categoria_operacional(t.categoria) as op, coalesce(t.conta_corrente, '') ilike '%perda%' as perda,
                   t.ultimo_recebimento - t.vencimento as dias
              from public.titulos t, p
             where lower(trim(t.situacao)) = 'recebido'
               and t.ultimo_recebimento between p.de and ((p.ate + interval '1 month')::date - 1)) x
     group by 1
  ),
  pe as (select v.mes as m, sum(v.valor) as v from public.vw_perdas_mes v where v.mes is not null group by v.mes),
  ds as (select c.mes as m, sum(c.desconto_concedido) as v from public.fn_concessoes_mensal((select de from p), (select ate from p)) c where c.mes is not null group by c.mes),
  -- renegociação: vencem no mês e (nota REN0000 ou previsão de recebimento em outro mês)
  rg as (
    select date_trunc('month', t.vencimento)::date as m,
           coalesce(sum(t.valor_conta) filter (where t.nota_fiscal ~* '^REN[0-9]'), 0) as ren,
           coalesce(sum(t.valor_conta) filter (where (t.nota_fiscal is null or t.nota_fiscal !~* '^REN[0-9]')
                                                 and t.previsao_recebimento is not null
                                                 and date_trunc('month', t.previsao_recebimento) <> date_trunc('month', t.vencimento)), 0) as prorr
      from public.titulos t, p
     where lower(t.situacao) not like '%cancelad%' and t.vencimento between p.de and ((p.ate + interval '1 month')::date - 1)
     group by 1
  ),
  nf as (select date_trunc('month', n.data_emissao)::date as m, count(*)::int as qtd from public.nf_cancelamentos n where n.origem <> 'omie' group by 1),
  fl as (select exists (select 1 from public.titulos t where t.previsao_recebimento is not null) as tem_prev,
                exists (select 1 from public.nf_cancelamentos n where n.origem <> 'omie') as tem_nf),
  ca as (select jsonb_build_object('ativos',     count(*) filter (where k.situacao = 'Ativo'),
                                   'suspensos',  count(*) filter (where k.situacao = 'Suspenso'),
                                   'cancelados', count(*) filter (where k.situacao = 'Cancelado')) as j
           from public.contratos k)
  ,
  calc as (
    select mm.m, mm.fim, p.atual,
           coalesce(rc.bruto, 0) - coalesce(rc.perda_omie, 0) as rec,
           coalesce(rc.f1, 0) as f1, coalesce(rc.f2, 0) as f2, coalesce(rc.f3, 0) as f3, coalesce(rc.f4, 0) as f4,
           coalesce(rc.f5, 0) as f5, coalesce(rc.f6, 0) as f6, coalesce(rc.f7, 0) as f7, coalesce(rc.juros, 0) as juros,
           sv.acum, sv.mes, sv.a30, sv.qtd, sv.rjt, sv.rj30, coalesce(sa.acum, 0) as acum_ant,
           coalesce(pe.v, 0) as perdas, coalesce(ds.v, 0) as desconto, coalesce(rg.ren, 0) as ren, coalesce(rg.prorr, 0) as prorr, coalesce(nf.qtd, 0) as nfs,
           fl.tem_prev, fl.tem_nf, ca.j as ctr_atual, fc.ativos, fc.suspensos, fc.cancelados, fc.competencia as fc_comp
      from mm
      cross join p cross join fl cross join ca
      join sv on sv.m = mm.m
      left join sv sa on sa.m = (mm.m - interval '1 month')::date
      left join rc on rc.m = mm.m
      left join pe on pe.m = mm.m
      left join ds on ds.m = mm.m
      left join rg on rg.m = mm.m
      left join nf on nf.m = mm.m
      left join public.fechamento_contratos fc on fc.competencia = mm.m
     where mm.m >= p.de
  )
  select c.m,
         jsonb_build_object(
           'competencia', c.m,
           'data_corte', c.fim,
           'previsao_recebimento', round(c.rec + c.mes, 2),
           'recebidos_total', round(c.rec, 2),
           'pct_recebimento', case when c.rec + c.mes > 0 then round(c.rec / (c.rec + c.mes), 6) end,
           'recebimento_atraso', round(c.f1 + c.f2 + c.f3 + c.f4 + c.f5 + c.f6 + c.f7, 2),
           'pct_recebimento_atraso', case when c.rec + c.mes > 0 then round((c.f1 + c.f2 + c.f3 + c.f4 + c.f5 + c.f6 + c.f7) / (c.rec + c.mes), 6) end,
           'atraso_faixas', jsonb_build_array(
               jsonb_build_object('faixa', 'De 1 a 5 dias',    'valor', round(c.f1, 2)),
               jsonb_build_object('faixa', 'De 6 a 10 dias',   'valor', round(c.f2, 2)),
               jsonb_build_object('faixa', 'De 11 a 15 dias',  'valor', round(c.f3, 2)),
               jsonb_build_object('faixa', 'De 16 a 30 dias',  'valor', round(c.f4, 2)),
               jsonb_build_object('faixa', 'De 31 a 60 dias',  'valor', round(c.f5, 2)),
               jsonb_build_object('faixa', 'De 61 a 90 dias',  'valor', round(c.f6, 2)),
               jsonb_build_object('faixa', 'Acima de 91 dias', 'valor', round(c.f7, 2))),
           'perdas', round(c.perdas, 2),
           'juros_multa_recebidos', round(c.juros, 2),
           'saldo_inadimplencia_acumulado', round(c.acum, 2),
           'saldo_inadimplencia_mes', round(c.mes, 2),
           'saldo_30_180', round(c.a30, 2),
           'qtd_titulos_vencidos', c.qtd,
           'ticket_medio', case when c.qtd > 0 then round(c.acum / c.qtd, 2) end,
           'pct_inadimplencia_mes', case when c.rec + c.mes > 0 then round(c.mes / (c.rec + c.mes), 6) end,
           'taxa_inadimplencia', case when c.rec + c.mes > 0 then round(c.a30 / (c.rec + c.mes), 6) end,
           'taxa_inadimplencia_sem_rj', case when c.rec + c.mes > 0 then round((c.a30 - c.rj30) / (c.rec + c.mes), 6) end,
           'recuperacao_judicial_total', round(c.rjt, 2),
           'recuperacao_inadimplencia', round(c.acum_ant + c.mes - c.acum - c.perdas, 2),
           'desconto_concedido', round(c.desconto, 2),
           'renegociacao', round(c.ren + c.prorr, 2),
           'renegociacao_ren', round(c.ren, 2),
           'renegociacao_prorrogados', round(c.prorr, 2),
           'renegociacao_sem_previsao', not c.tem_prev,
           'nfs_canceladas', case when c.tem_nf then c.nfs end,
           'contratos', case when c.m = c.atual then c.ctr_atual
                             when c.fc_comp is not null then jsonb_build_object('ativos', c.ativos, 'suspensos', c.suspensos, 'cancelados', c.cancelados) end
         )
    from calc c
   order by c.m
$$;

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

-- Matriz no formato da planilha (ver 0023), agora com um único cálculo para todos os meses.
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

-- ProFin — atualização 0028 (fechamento: títulos que venceram no mês e ainda não estavam atrasados no dia do fechamento). Para bancos que JÁ rodaram 0027. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0028 — Fechamento: o que venceu no mês e ainda não aparecia como "atrasado" no dia do fechamento também conta.
--
-- Regra do Financeiro: título que venceu no mês e continua em aberto no fechamento entra na inadimplência do mês e na acumulada, mesmo que o
-- Omie ainda o mostre como "Vence hoje" ou "A vencer (D+1)" (o Omie só vira "Atrasado" no dia seguinte ao vencimento).
--   • Fechamento no último dia do mês: vencido = vencimento até o último dia do mês (inclui o que vence naquele dia).
--   • Em aberto com situação "Vence hoje" ou "A vencer": conta se a previsão de recebimento NÃO foi para depois do fim do mês.
--     Título prorrogado (previsão em mês seguinte, renegociado) não conta como atrasado — ele entra em "Renegociação".
--   • Meses já passados: o que está em aberto hoje já aparece como "Atrasado" e continua contando; nada muda neles.
-- Mesmas colunas e chaves de antes; só muda a regra do corte do mês e das situações abertas.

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
           case when d::date < p.atual or public.hoje() >= ((d + interval '1 month')::date - 1)
                then ((d + interval '1 month')::date)          -- mês passado, ou fechamento no último dia: vencido = vencimento até o último dia do mês
                else public.hoje() end                          as corte
      from p, generate_series(p.de - interval '1 month', p.ate, interval '1 month') d
  ),
  tit as materialized (
    select t.vencimento, t.ultimo_recebimento as rec, t.previsao_recebimento as prev, lower(trim(t.situacao)) as sit, t.valor_conta, t.valor_a_receber,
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
                    else (t.sit like 'atrasad%' or t.sit like 'recebido parcialmente%'
                          or ((t.sit like 'vence hoje%' or t.sit like 'a vencer%') and (t.prev is null or t.prev <= mm.fim)))   -- ainda não marcado como atrasado no dia do fechamento
                         and t.valor_a_receber > 0 end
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

revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;

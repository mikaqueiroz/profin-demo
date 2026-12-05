-- ProFin — atualização 0126 (painel de descontos e isenções: o que pedimos e o que deixamos de ganhar, a partir das Concessões). Para bancos que JÁ rodaram 0125. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0126 — Painel: o que pedimos e o que deixamos de ganhar com DESCONTOS e ISENÇÕES (vem das Concessões, não do fluxo de cancelamento).
-- O card do painel lia o registro de cancelamento/retenção do cálculo de faturamento e mostrava o valor cheio do contrato. O que a diretoria quer ver é quanto se deixa de faturar
-- por mês por causa dos descontos e isenções concedidos. fn_descontos_mensal(até o mês, quantidade de meses) devolve, mês a mês:
--   • solicitados (fluxo): descontos e isenções pedidos naquele mês (mês da concessão, qualquer situação menos cancelada) — quantidade e valor MENSAL do desconto (percentual × valor do contrato);
--   • deixamos de ganhar (estoque): descontos e isenções APROVADOS (aprovada ou finalizada) em vigor naquele mês — do mês de início ao último mês das parcelas — quantidade e valor mensal abdicado,
--     separados em isenção total (100%) e desconto (menos de 100%).
-- Pode ser rodado de novo sem erro.

create or replace function public.fn_descontos_mensal(p_ate date default null, p_meses int default 12) returns table (
  competencia date, solicitados_qtd int, solicitados_valor numeric, ativos_qtd int, ativos_valor numeric,
  isencao_qtd int, isencao_valor numeric, desconto_qtd int, desconto_valor numeric)
language sql stable as $$
  with fim as (select date_trunc('month', coalesce(p_ate, public.hoje()))::date as comp),
  meses as (select g::date as m from fim, generate_series((fim.comp - make_interval(months => greatest(p_meses, 1) - 1))::date, fim.comp, interval '1 month') g),
  sol as (
    select date_trunc('month', v.mes_concedido)::date as m, count(*)::int as qtd, coalesce(sum(v.desconto_mes), 0) as val
      from public.vw_concessoes v where v.situacao <> 'cancelada' group by 1),
  ati as (
    select m.m, count(*)::int as qtd, coalesce(sum(v.desconto_mes), 0) as val,
           count(*) filter (where v.tipo = 'Isenção total')::int as iqtd, coalesce(sum(v.desconto_mes) filter (where v.tipo = 'Isenção total'), 0) as ival,
           count(*) filter (where v.tipo <> 'Isenção total')::int as dqtd, coalesce(sum(v.desconto_mes) filter (where v.tipo <> 'Isenção total'), 0) as dval
      from meses m join public.vw_concessoes v on v.situacao in ('aprovada', 'finalizada') and m.m between date_trunc('month', v.mes_inicio)::date and v.mes_fim
     group by m.m)
  select m.m, coalesce(s.qtd, 0), round(coalesce(s.val, 0), 2), coalesce(a.qtd, 0), round(coalesce(a.val, 0), 2),
         coalesce(a.iqtd, 0), round(coalesce(a.ival, 0), 2), coalesce(a.dqtd, 0), round(coalesce(a.dval, 0), 2)
    from meses m left join sol s on s.m = m.m left join ati a on a.m = m.m
   order by m.m
$$;

grant execute on function public.fn_descontos_mensal(date, int) to authenticated;

notify pgrst, 'reload schema';
select public.registrar_versao(126, 'painel_descontos_e_isencoes_mensal');

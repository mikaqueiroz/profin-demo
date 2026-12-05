-- ProFin — atualização 0108 (painel: cancelamentos solicitados e valores que deixamos de ganhar, mês a mês). Para bancos que JÁ rodaram 0107. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0108 — Painel: valores que deixamos de ganhar e valores solicitados em cada mês (cancelamentos).
-- fn_cancelamentos_mensal(até o mês, quantidade de meses) devolve, mês a mês, DUAS métricas sobre os pedidos de cancelamento registrados no cálculo de faturamento
-- (contrato em cancelamento, com a etapa do pipeline — fat_validacao_contrato):
--   • solicitados (fluxo): contratos cujo PRIMEIRO pedido de cancelamento foi registrado naquele mês — quantidade e valor mensal do contrato (Omie);
--   • deixamos de ganhar (estoque): contratos com pedido de cancelamento que CONTINUAM ATIVOS naquele mês, isto é, o último registro até o mês ainda é de cancelamento e o pipeline
--     não chegou ao fim (“Atendimento concluído”) nem foi desfeito por um “vai faturar” — quantidade e valor mensal do contrato (Omie).
-- O valor de referência é o valor mensal do contrato no Omie. Só entra o que foi registrado no ProFin (o histórico começa no primeiro registro). Pode ser rodado de novo sem erro.

create or replace function public.fn_cancelamentos_mensal(p_ate date default null, p_meses int default 12) returns table (
  competencia date, solicitados_qtd int, solicitados_valor numeric, ativos_qtd int, ativos_valor numeric)
language sql stable as $$
  with fim as (select date_trunc('month', coalesce(p_ate, public.hoje()))::date as comp),
  meses as (select g::date as m from fim, generate_series((fim.comp - make_interval(months => greatest(p_meses, 1) - 1))::date, fim.comp, interval '1 month') g),
  final as (select e.etapa from public.fat_cancelamento_etapas e where e.ativo order by e.ordem desc limit 1),
  prim as (select v.contrato, min(v.competencia) as primeira from public.fat_validacao_contrato v where v.em_cancelamento group by v.contrato),
  valor as (select k.numero as contrato, coalesce(k.valor_mensal, 0) as v from public.contratos k),
  sol as (
    select p.primeira as m, count(*)::int as qtd, coalesce(sum(vl.v), 0) as val
      from prim p join valor vl on vl.contrato = p.contrato group by p.primeira),
  ult as (
    select m.m, x.contrato, x.em_cancelamento, x.etapa
      from meses m
      cross join lateral (select distinct on (v.contrato) v.contrato, v.em_cancelamento, v.etapa from public.fat_validacao_contrato v where v.competencia <= m.m order by v.contrato, v.competencia desc) x),
  ati as (
    select u.m, count(*)::int as qtd, coalesce(sum(vl.v), 0) as val
      from ult u join valor vl on vl.contrato = u.contrato
     where u.em_cancelamento and u.etapa is distinct from (select etapa from final) group by u.m)
  select m.m, coalesce(s.qtd, 0), round(coalesce(s.val, 0), 2), coalesce(a.qtd, 0), round(coalesce(a.val, 0), 2)
    from meses m left join sol s on s.m = m.m left join ati a on a.m = m.m
   order by m.m
$$;

notify pgrst, 'reload schema';

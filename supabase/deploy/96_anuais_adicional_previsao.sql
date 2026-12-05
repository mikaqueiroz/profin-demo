-- ProFin — atualização 0096 (contratos anuais: valor da placa herdado, placas adicionais do período e previsão de faturamento). Para bancos que JÁ rodaram 0095. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0096 — Contratos anuais: valor da placa adicional herdado, índice de placas adicionais do período e previsão de faturamento.
--   • Condição com franquia ou valor da placa em branco (planilha com várias vigências) HERDA o valor da vigência anterior: o cálculo, o faturamento do mês e a lista usam a condição mais
--     recente que tem o valor, em vez de ficar sem adicional;
--   • fn_anuais_previsao(): por contrato ativo, o período em andamento — placas atuais, placas adicionais agora, adicional já acumulado, adicional previsto até o fechamento do período
--     (meses que faltam × o adicional do último mês com dado) e a previsão do faturamento (anuidade + adicional previsto).
-- Pode ser rodado de novo sem erro.

create or replace view public.vw_anuais_mensal with (security_invoker = true) as
select v.contrato, v.competencia, sum(v.placas)::int as placas, count(*)::int as unidades, bool_or(v.fonte = 'Opslog') as opslog,
       k.franquia_placas, k.valor_placa_adicional,
       case when not c.cobra_adicional or k.franquia_placas is null or k.valor_placa_adicional is null then null
            when c.compensa_credito then (sum(v.placas) - k.franquia_placas) * k.valor_placa_adicional
            else greatest(sum(v.placas) - k.franquia_placas, 0) * k.valor_placa_adicional end as adicional
  from public.vw_anuais_placas v
  join public.anuais_contratos c on c.contrato = v.contrato
  left join lateral (select (select kk.franquia_placas from public.anuais_condicoes kk where kk.contrato = v.contrato and kk.vigencia_inicio <= v.competencia and kk.franquia_placas is not null order by kk.vigencia_inicio desc limit 1) as franquia_placas,
                       (select kk.valor_placa_adicional from public.anuais_condicoes kk where kk.contrato = v.contrato and kk.vigencia_inicio <= v.competencia and kk.valor_placa_adicional is not null order by kk.vigencia_inicio desc limit 1) as valor_placa_adicional) k on true
 where v.placas is not null
   and not (v.cod_unidade = 0 and exists (select 1 from public.vw_anuais_placas o where o.contrato = v.contrato and o.competencia = v.competencia and o.cod_unidade <> 0 and o.placas is not null))
 group by v.contrato, v.competencia, k.franquia_placas, k.valor_placa_adicional, c.cobra_adicional, c.compensa_credito;

create or replace function public.fn_anuais_mes(p_competencia date) returns table (
  contrato text, cliente text, situacao text, periodicidade_meses int, meses_faturamento int[], valor_anuidade numeric, cobra_adicional boolean,
  franquia_placas int, valor_placa_adicional numeric, placas_atual int, meses_com_dado int, meses_esperados int, adicional_periodo numeric, total_calculado numeric,
  faturado boolean, faturado_em timestamptz, valor_faturado numeric, nf text, nota text, alerta text)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  k as (select a.* from public.anuais_contratos a, c where extract(month from c.comp)::int = any(a.meses_faturamento)),
  per as (
    select k.contrato, g::date as competencia
      from k, c, lateral generate_series((c.comp - make_interval(months => k.periodicidade_meses - 1))::date, c.comp, interval '1 month') g),
  m as (
    select per.contrato, count(mm.placas) as com_dado, sum(mm.adicional) as adicional,
           max(mm.placas) filter (where mm.competencia = (select comp from c)) as placas_atual
      from per left join public.vw_anuais_mensal mm on mm.contrato = per.contrato and mm.competencia = per.competencia group by per.contrato),
  cond as (
    select k.contrato, (select kk.franquia_placas from public.anuais_condicoes kk, c where kk.contrato = k.contrato and kk.vigencia_inicio <= c.comp and kk.franquia_placas is not null order by kk.vigencia_inicio desc limit 1) as franquia,
           (select kk.valor_placa_adicional from public.anuais_condicoes kk, c where kk.contrato = k.contrato and kk.vigencia_inicio <= c.comp and kk.valor_placa_adicional is not null order by kk.vigencia_inicio desc limit 1) as valor
      from k)
  select k.contrato, k.cliente, k.situacao, k.periodicidade_meses, k.meses_faturamento, k.valor_total, k.cobra_adicional, cond.franquia, cond.valor,
         m.placas_atual::int, m.com_dado::int, k.periodicidade_meses, case when k.cobra_adicional then m.adicional end,
         round(coalesce(k.valor_total, 0) + coalesce(case when k.cobra_adicional then m.adicional end, 0), 2),
         (f.contrato is not null), f.faturado_em, case when f.contrato is not null then coalesce(f.valor_anuidade, 0) + coalesce(f.valor_adicional, 0) end, f.nf, f.nota,
         case when k.situacao <> 'Ativo' then 'situacao'
              when k.valor_total is null then 'sem_valor'
              when k.cobra_adicional and (cond.franquia is null or cond.valor is null) then 'sem_regra'
              when k.cobra_adicional and m.com_dado < k.periodicidade_meses then 'dados_incompletos' end
    from k join m on m.contrato = k.contrato join cond on cond.contrato = k.contrato cross join c
    left join public.anuais_faturamentos f on f.competencia = c.comp and f.contrato = k.contrato
   order by k.cliente
$$;

create or replace view public.vw_anuais_contratos with (security_invoker = true) as
select a.*,
       (select min(d::date) from generate_series(date_trunc('month', public.hoje())::date, (date_trunc('month', public.hoje()) + interval '23 months')::date, interval '1 month') d
         where extract(month from d)::int = any(a.meses_faturamento)) as proximo_faturamento,
       (select max(f.competencia) from public.anuais_faturamentos f where f.contrato = a.contrato) as ultimo_faturamento,
       (select m.competencia from public.vw_anuais_mensal m where m.contrato = a.contrato and m.competencia <= date_trunc('month', public.hoje())::date order by m.competencia desc limit 1) as competencia_placas,
       (select m.placas from public.vw_anuais_mensal m where m.contrato = a.contrato and m.competencia <= date_trunc('month', public.hoje())::date order by m.competencia desc limit 1) as placas_atual,
       (select k.franquia_placas from public.anuais_condicoes k where k.contrato = a.contrato and k.vigencia_inicio <= date_trunc('month', public.hoje())::date and k.franquia_placas is not null order by k.vigencia_inicio desc limit 1) as franquia_placas,
       (select k.valor_placa_adicional from public.anuais_condicoes k where k.contrato = a.contrato and k.vigencia_inicio <= date_trunc('month', public.hoje())::date and k.valor_placa_adicional is not null order by k.vigencia_inicio desc limit 1) as valor_placa_adicional,
       (select k.regra_adicional from public.anuais_condicoes k where k.contrato = a.contrato order by k.vigencia_inicio desc limit 1) as regra_adicional,
       (select count(*) from public.anuais_unidades u where u.contrato = a.contrato)::int as unidades
  from public.anuais_contratos a;

-- Período em andamento de cada contrato anual: placas adicionais agora, adicional já acumulado e a previsão do faturamento (anuidade + adicional previsto)
-- O período termina no próximo mês de faturamento e tem a duração da periodicidade. O adicional previsto = o acumulado dos meses com placas + os meses que faltam × o adicional do último mês com dado.
create or replace function public.fn_anuais_previsao() returns table (
  contrato text, cliente text, proximo_faturamento date, periodo_inicio date, meses_total int, meses_com_dado int, meses_restantes int,
  franquia int, valor_placa numeric, placas_atual int, competencia_placas date, placas_adicionais int, adicional_acumulado numeric, adicional_previsto numeric, anuidade numeric, previsao_total numeric)
language sql stable as $$
  with h as (select date_trunc('month', public.hoje())::date as hoje),
  k as (
    select a.*, (select min(d::date) from generate_series((select hoje from h), ((select hoje from h) + interval '23 months')::date, interval '1 month') d where extract(month from d)::int = any (a.meses_faturamento)) as prox
      from public.anuais_contratos a where a.situacao = 'Ativo' and a.meses_faturamento is not null),
  p as (select k.*, (k.prox - make_interval(months => k.periodicidade_meses - 1))::date as ini from k where k.prox is not null),
  m as (
    select p.contrato, count(mm.placas)::int as com_dado, sum(mm.adicional) as acum, (array_agg(mm.placas order by mm.competencia desc) filter (where mm.placas is not null))[1] as placas_ult, max(mm.competencia) as ult
      from p left join public.vw_anuais_mensal mm on mm.contrato = p.contrato and mm.competencia between p.ini and least(p.prox, (select hoje from h))
     group by p.contrato),
  c as (
    select p.contrato,
           (select kk.franquia_placas from public.anuais_condicoes kk where kk.contrato = p.contrato and kk.vigencia_inicio <= (select hoje from h) and kk.franquia_placas is not null order by kk.vigencia_inicio desc limit 1) as franquia,
           (select kk.valor_placa_adicional from public.anuais_condicoes kk where kk.contrato = p.contrato and kk.vigencia_inicio <= (select hoje from h) and kk.valor_placa_adicional is not null order by kk.vigencia_inicio desc limit 1) as valor
      from p),
  x as (
    select p.contrato, p.cliente, p.prox, p.ini, p.periodicidade_meses as total, m.com_dado, m.ult, m.placas_ult, c.franquia, c.valor, p.valor_total, p.cobra_adicional, p.compensa_credito, coalesce(m.acum, 0) as acum,
           case when m.ult is null then p.periodicidade_meses else greatest(((extract(year from p.prox) - extract(year from m.ult)) * 12 + extract(month from p.prox) - extract(month from m.ult))::int, 0) end as restantes,
           case when not p.cobra_adicional or c.franquia is null or c.valor is null or m.placas_ult is null then null
                when p.compensa_credito then (m.placas_ult - c.franquia) * c.valor
                else greatest(m.placas_ult - c.franquia, 0) * c.valor end as adic_ult
      from p join m on m.contrato = p.contrato join c on c.contrato = p.contrato)
  select x.contrato, x.cliente, x.prox, x.ini, x.total, coalesce(x.com_dado, 0), x.restantes, x.franquia, x.valor, x.placas_ult, x.ult,
         case when not x.cobra_adicional or x.franquia is null or x.placas_ult is null then null else greatest(x.placas_ult - x.franquia, 0) end,
         case when x.cobra_adicional then x.acum end,
         case when x.cobra_adicional then round(x.acum + x.restantes * coalesce(x.adic_ult, 0), 2) end,
         x.valor_total,
         round(coalesce(x.valor_total, 0) + case when x.cobra_adicional then x.acum + x.restantes * coalesce(x.adic_ult, 0) else 0 end, 2)
    from x
   order by x.cliente, x.contrato
$$;

notify pgrst, 'reload schema';

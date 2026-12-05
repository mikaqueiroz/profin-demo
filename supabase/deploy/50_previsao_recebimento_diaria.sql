-- ProFin — atualização 0050 (previsão de recebimento diária dentro do mês, no Dashboard). Para bancos que JÁ rodaram 0049. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0050 — Previsão de recebimento DIÁRIA dentro do mês (Dashboard).
-- Dia a dia do mês: o que já entrou (realizado, pela data do último recebimento) e a projeção dos dias que faltam, calculada pelo comportamento de
-- pagamento dos últimos meses. Complementa a previsão de FECHAMENTO (fn_previsao_mes), que projeta onde as metas de inadimplência terminam o mês.
--
-- Cálculo (tudo em DIAS ÚTEIS, seg–sex; sábado e domingo valem o dia útil seguinte; feriados não são considerados):
--   1. Base: títulos operacionais (sem mútuo, empréstimo e reembolso) cuja data prevista (previsão de recebimento do Omie; sem ela, o vencimento) caiu na janela
--      dos “meses-base” (parâmetro previsao_meses_base), terminando 45 dias antes de hoje para que todos tenham 30 dias úteis de observação.
--   2. Atraso de cada título da base = dias úteis entre a data prevista e o último recebimento (negativo = pagou antes). A distribuição f(k) é a parte do VALOR
--      da base paga com atraso k; o que não foi pago em até 30 dias úteis (ou foi pago parcialmente) fica fora de f e conta como “não pago no horizonte”.
--   3. Cada título em aberto hoje tem idade k_agora (dias úteis desde a data prevista). Sobrevivência S(k) = 1 − Σ f(j≤k). A chance de ele entrar no dia útil t é
--      f(k_agora + dias úteis até t) ÷ S(k_agora): é a probabilidade de pagar naquele dia SABENDO que ainda não pagou. Valor esperado = saldo a receber × chance.
--   4. Componentes: “a vencer” (idade < 0), “vencidos recentes” (0 a 30) e “vencidos antigos” (acima de 30 dias úteis de atraso): estes não têm distribuição,
--      então entra a média diária do que se recuperou deles nos últimos 120 dias, limitada ao saldo que existe.
--   5. Hoje conta como dia realizado (o recebimento do próprio dia só aparece depois da integração bancária: D+1); a projeção começa amanhã.
-- Recebimento parcial NÃO é pago. Pode ser rodado de novo sem erro.

-- Número do dia útil (segunda-feira de 03/01/2000 = 0). Sábado e domingo valem o dia útil seguinte (a segunda).
create or replace function public.fn_du(d date) returns int language sql immutable as $$
  select (((d - date '2000-01-03') / 7) * 5 + case when ((d - date '2000-01-03') % 7) >= 5 then 5 else ((d - date '2000-01-03') % 7) end)::int
$$;

-- Títulos considerados na previsão de recebimento (mesmos critérios dos recebidos do Fechamento)
create or replace view public.vw_previsao_titulos with (security_invoker = true) as
select tt.id_omie, tt.valor_conta, tt.valor_a_receber, coalesce(tt.valor_recebido, tt.valor_conta) as valor_recebido_ou_conta,
       tt.vencimento, coalesce(tt.previsao_recebimento, tt.vencimento) as data_prevista, tt.ultimo_recebimento,
       (lower(trim(tt.situacao)) in ('recebido', 'liquidado')) as pago,
       ((lower(trim(tt.situacao)) like 'a vencer%' or lower(trim(tt.situacao)) like 'atrasad%' or lower(trim(tt.situacao)) like 'recebido parcialmente%') and tt.valor_a_receber > 0) as em_aberto
  from public.titulos tt
 where lower(tt.situacao) not like '%cancelad%' and public.fn_categoria_operacional(tt.categoria) and coalesce(tt.conta_corrente, '') not ilike '%perda%';

-- Distribuição de atraso (em dias úteis) da base: k de −30 a 30, com f (parte do valor paga com esse atraso) e a sobrevivência S
create or replace function public.fn_previsao_recebimento_dist(p_hoje date default public.hoje())
returns table (k int, f numeric, sobrevivencia numeric, qtd_base int, valor_base numeric, base_de date, base_ate date)
language sql stable as $$
  with p as (
    select p_hoje - 45 as ate, p_hoje - 45 - 30 * greatest(1, public.param('previsao_meses_base')::int) as de
  ), h as (
    select t.valor_conta as w,
           case when t.pago and t.ultimo_recebimento is not null
                then case when public.fn_du(t.ultimo_recebimento) - public.fn_du(t.data_prevista) > 30 then null
                          else greatest(public.fn_du(t.ultimo_recebimento) - public.fn_du(t.data_prevista), -30) end end as k
      from public.vw_previsao_titulos t, p where t.data_prevista between p.de and p.ate
  ), tot as (select coalesce(sum(w), 0) as v, count(*)::int as n from h), ks as (select g as k from generate_series(-30, 30) g),
  d as (
    select ks.k, case when tot.v > 0 then coalesce(sum(h.w) filter (where h.k = ks.k), 0) / tot.v else 0 end as f
      from ks cross join tot left join h on true group by ks.k, tot.v
  )
  select d.k, d.f, 1 - sum(d.f) over (order by d.k), tot.n, tot.v, (select de from p), (select ate from p)
    from d cross join tot order by d.k
$$;

-- A previsão dia a dia do mês: realizado até hoje, projeção dos dias úteis seguintes e o acumulado
create or replace function public.fn_previsao_recebimento_diaria(p_hoje date default public.hoje())
returns table (dia date, dia_util boolean, tipo text, realizado numeric, projetado numeric, a_vencer numeric, vencidos numeric, antigos numeric, acumulado numeric, previsto_vencimentos numeric)
language sql stable as $$
  with p as (select p_hoje as h, date_trunc('month', p_hoje)::date as m0, (date_trunc('month', p_hoje) + interval '1 month - 1 day')::date as fim, public.fn_du(p_hoje) as du_h),
  dist as (select * from public.fn_previsao_recebimento_dist(p_hoje)),
  dias as (select g::date as dia, extract(isodow from g) < 6 as util from p, generate_series(p.m0, p.fim, interval '1 day') g),
  aberto as (
    select t.valor_a_receber as v, p.du_h - public.fn_du(t.data_prevista) as k_agora
      from public.vw_previsao_titulos t, p where t.em_aberto
  ),
  esp as (   -- esperado por dia útil futuro e componente
    select d.dia, case when a.k_agora < 0 then 'a_vencer' else 'vencidos' end as comp,
           sum(a.v * f.f / nullif(s.sobrevivencia, 0)) as val
      from dias d cross join p
      join aberto a on a.k_agora between -30 and 30
      join dist f on f.k = a.k_agora + (public.fn_du(d.dia) - p.du_h)
      join dist s on s.k = a.k_agora
     where d.util and d.dia > p.h
     group by d.dia, case when a.k_agora < 0 then 'a_vencer' else 'vencidos' end
  ),
  antigos as (   -- média diária do que se recuperou de títulos com mais de 30 dias úteis de atraso, limitada ao saldo que existe
    select coalesce((select sum(t.valor_recebido_ou_conta) from public.vw_previsao_titulos t, p
                      where t.pago and t.ultimo_recebimento between p.h - 120 and p.h
                        and public.fn_du(t.ultimo_recebimento) - public.fn_du(t.data_prevista) > 30), 0)
           / greatest((select count(*) from p, generate_series(p.h - 120, p.h, interval '1 day') g where extract(isodow from g) < 6), 1) as taxa,
           coalesce((select sum(a.v) from aberto a where a.k_agora > 30), 0) as estoque,
           (select count(*) from dias d, p where d.util and d.dia > p.h) as dias_fut
  ),
  rea as (
    select t.ultimo_recebimento as dia, sum(t.valor_recebido_ou_conta) as v
      from public.vw_previsao_titulos t, p where t.pago and t.ultimo_recebimento between p.m0 and p.h group by t.ultimo_recebimento
  ),
  prv as (
    select t.vencimento as dia, sum(t.valor_conta) as v from public.vw_previsao_titulos t, p where t.vencimento between p.m0 and p.fim group by t.vencimento
  ),
  x as (
    select d.dia, d.util, case when d.dia < p.h then 'realizado' when d.dia = p.h then 'hoje' else 'projetado' end as tipo,
           case when d.dia <= p.h then coalesce(rea.v, 0) end as realizado,
           case when d.dia > p.h and d.util then coalesce((select e.val from esp e where e.dia = d.dia and e.comp = 'a_vencer'), 0) end as a_vencer,
           case when d.dia > p.h and d.util then coalesce((select e.val from esp e where e.dia = d.dia and e.comp = 'vencidos'), 0) end as vencidos,
           case when d.dia > p.h and d.util then least(an.taxa, case when an.dias_fut > 0 then an.estoque / an.dias_fut else 0 end) end as antigos,
           coalesce(prv.v, 0) as previsto
      from dias d cross join p cross join antigos an
      left join rea on rea.dia = d.dia left join prv on prv.dia = d.dia
  )
  select x.dia, x.util, x.tipo, round(x.realizado, 2),
         case when x.tipo = 'projetado' and x.util then round(coalesce(x.a_vencer, 0) + coalesce(x.vencidos, 0) + coalesce(x.antigos, 0), 2) end,
         round(x.a_vencer, 2), round(x.vencidos, 2), round(x.antigos, 2),
         round(sum(coalesce(x.realizado, 0) + case when x.tipo = 'projetado' then coalesce(x.a_vencer, 0) + coalesce(x.vencidos, 0) + coalesce(x.antigos, 0) else 0 end) over (order by x.dia), 2),
         round(x.previsto, 2)
    from x order by x.dia
$$;

-- Números do cálculo (para a explicação na tela): base, atrasos típicos, estoque por idade e o que a projeção soma
create or replace function public.fn_previsao_recebimento_calculo(p_hoje date default public.hoje()) returns jsonb
language sql stable as $$
  with p as (select p_hoje as h, date_trunc('month', p_hoje)::date as m0, (date_trunc('month', p_hoje) + interval '1 month - 1 day')::date as fim, public.fn_du(p_hoje) as du_h),
  dist as (select * from public.fn_previsao_recebimento_dist(p_hoje)),
  ab as (select t.valor_a_receber as v, p.du_h - public.fn_du(t.data_prevista) as k from public.vw_previsao_titulos t, p where t.em_aberto),
  d as (select * from public.fn_previsao_recebimento_diaria(p_hoje)),
  b as (select max(qtd_base) as n, max(valor_base) as v, max(base_de) as de, max(base_ate) as ate from dist)
  select jsonb_build_object(
    'hoje', p_hoje, 'mes', (select m0 from p), 'fim', (select fim from p),
    'dias_uteis_restantes', (select count(*)::int from d where tipo = 'projetado' and dia_util),
    'base', jsonb_build_object('de', (select de from b), 'ate', (select ate from b), 'titulos', (select n from b), 'valor', (select round(v, 2) from b), 'meses', greatest(1, public.param('previsao_meses_base')::int)),
    'pct_no_dia', (select round(coalesce(f, 0), 4) from dist where k = 0),
    'pct_antes', (select round(coalesce(sum(f), 0), 4) from dist where k < 0),
    'pct_ate_5_du', (select round(coalesce(sum(f), 0), 4) from dist where k between 0 and 5),
    'pct_ate_30_du', (select round(coalesce(sum(f), 0), 4) from dist where k between -30 and 30),
    'pct_nao_pago', (select round(coalesce(1 - sum(f), 0), 4) from dist),
    'estoque', jsonb_build_object(
        'a_vencer', (select coalesce(round(sum(v), 2), 0) from ab where k < 0),
        'vencidos_recentes', (select coalesce(round(sum(v), 2), 0) from ab where k between 0 and 30),
        'vencidos_antigos', (select coalesce(round(sum(v), 2), 0) from ab where k > 30)),
    'realizado_ate_hoje', (select coalesce(round(sum(realizado), 2), 0) from d),
    'projetado_restante', (select coalesce(round(sum(projetado), 2), 0) from d),
    'previsao_mes', (select coalesce(round(sum(realizado), 2), 0) + coalesce(round(sum(projetado), 2), 0) from d),
    'previsto_vencimentos_mes', (select coalesce(round(sum(previsto_vencimentos), 2), 0) from d),
    'componentes', jsonb_build_object('a_vencer', (select coalesce(round(sum(a_vencer), 2), 0) from d), 'vencidos', (select coalesce(round(sum(vencidos), 2), 0) from d), 'antigos', (select coalesce(round(sum(antigos), 2), 0) from d))
  )
$$;

revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;
revoke execute on function public.fat_itens_historico_trg() from authenticated;
revoke execute on function public.casos_titulos_trg() from authenticated;

notify pgrst, 'reload schema';

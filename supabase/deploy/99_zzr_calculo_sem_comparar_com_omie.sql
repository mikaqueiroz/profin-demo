-- ProFin — atualização 0170 (o cálculo do faturamento não compara mais com o valor do Omie). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0170 — O cálculo do faturamento não compara mais com o valor do Omie.
-- Os valores do ProFin estão sendo revisados para que o Omie fique igual ao cálculo (e haverá integração): comparar o cálculo com o valor do contrato no Omie só gera ruído.
--   • vw_fat_contratos: a referência do contrato (e a diferença para ela) deixa de usar o valor mensal do Omie. Passa a ser o cálculo do mês anterior no ProFin; sem ele, a prova real do mês anterior;
--     sem ela, a soma das linhas do mês anterior. As colunas valor_omie e situacao_omie continuam existindo (o Omie segue sendo o cadastro), mas nada do cálculo as compara.
--   • fn_fat_vinculos: o alerta “Emitido ≠ calculado” (título emitido no Omie × valor calculado) deixa de existir. O “lançado sugerido” (emitido igual ao calculado) continua só como atalho para marcar.
-- Pode ser rodado de novo sem erro.

create or replace view public.vw_fat_contratos with (security_invoker = true) as
with prova as (
  select h.competencia, h.contrato, max(h.prova_real) as prova_real
    from public.fat_hist h where h.origem = 'planilha' and h.prova_real > 0 group by h.competencia, h.contrato
), agg as (
  select v.competencia, v.contrato,
         max(v.empresa) as empresa,
         min(case when v.projeto_omie ilike 'const%' or v.projeto_omie ilike 'projeto 30%' then 1 when v.projeto_omie ilike 'valida%' then 2 when v.projeto_omie ilike 'vari%' then 3 when v.projeto_omie ilike 'pre%' then 4 when v.projeto_omie ilike 'cart%' then 5 else 6 end) as etapa_ord,
         count(*) filter (where v.cobra) as linhas_cobrando,
         coalesce(max(ag.valor), round(coalesce(sum(v.valor_final) filter (where v.cobra and sj.contrato is null), 0) + (select coalesce(sum(s.valor), 0) from public.fat_ajuste_servico s where s.competencia = v.competencia and s.contrato = v.contrato)
                                                 + case when count(*) filter (where v.cobra) > 0 then (select coalesce(sum(m.valor), 0) from public.fat_modelo_servicos(v.contrato, v.competencia) m) else 0 end, 2)) as valor_novo,
         round(coalesce(sum(v.valor_ant), 0), 2) as valor_anterior,
         round(coalesce(sum(v.valor_planilha), 0), 2) as valor_planilha,
         count(*) filter (where v.alteracao is not null) as qtd_alteradas,
         count(*) filter (where v.alteracao = 'faixa') as qtd_faixa,
         count(*) filter (where v.alteracao = 'valor') as qtd_valor,
         count(*) filter (where v.alteracao = 'novo') as qtd_novos,
         count(*) filter (where v.alteracao = 'removido') as qtd_removidos,
         count(*) filter (where v.pendente_manual and ag.contrato is null and sj.contrato is null) as pendentes_manuais,
         round(coalesce(sum(v.valor_calc) filter (where v.pendente_manual and ag.contrato is null and sj.contrato is null), 0), 2) as referencia_manual
    from public.vw_fat_linhas v
    left join public.fat_ajuste_contrato ag on ag.competencia = v.competencia and ag.contrato = v.contrato
    left join public.fat_ajuste_servico sj on sj.competencia = v.competencia and sj.contrato = v.contrato and sj.codigo_produto is not distinct from v.codigo_produto
   where v.contrato is not null and (v.cobra or v.alteracao is not null or exists (select 1 from public.anuais_contratos x where x.contrato = v.contrato and x.situacao = 'Ativo' and x.meses_faturamento is not null and not (extract(month from v.competencia)::int = any (x.meses_faturamento))))
   group by v.competencia, v.contrato
)
select a.competencia, a.contrato,
       coalesce(cl.nome_fantasia, cl.razao_social, a.empresa) as cliente, k.cnpj,
       a.linhas_cobrando, a.valor_novo, a.valor_anterior, k.valor_mensal as valor_omie, k.situacao as situacao_omie,
       a.valor_planilha, p.prova_real, pa.prova_real as prova_anterior,
       coalesce(case when la.competencia is not null then nullif(a.valor_anterior, 0) end, pa.prova_real, nullif(a.valor_anterior, 0)) as valor_referencia,
       case when la.competencia is not null and nullif(a.valor_anterior, 0) is not null then 'Cálculo do mês anterior no ProFin' when pa.prova_real is not null then 'Prova real do mês anterior' when a.valor_anterior > 0 then 'Soma das linhas do mês anterior' end as fonte_referencia,
       a.qtd_alteradas, a.qtd_faixa, a.qtd_valor, a.qtd_novos, a.qtd_removidos, a.pendentes_manuais, a.referencia_manual,
       round(a.valor_novo - coalesce(case when la.competencia is not null then nullif(a.valor_anterior, 0) end, pa.prova_real, nullif(a.valor_anterior, 0), 0), 2) as diferenca_referencia,
       round(a.valor_novo - coalesce(p.prova_real, 0), 2) as diferenca_prova,
       case a.etapa_ord when 1 then 'Constantes' when 2 then 'Validação' when 3 then 'Variáveis' when 4 then 'Pré-notas' when 5 then 'Cartão de Crédito' else 'Sem projeto' end as etapa,
       (an.contrato is not null) as anual,
       (an.contrato is not null and extract(month from a.competencia)::int = any(an.meses_faturamento)) as anual_fatura_no_mes,
       (coalesce(ad.conferido, false) or (an.contrato is not null and an.meses_faturamento is not null and not (extract(month from a.competencia)::int = any (an.meses_faturamento)))) as conferido, (coalesce(ad.pre_nota_enviada, false) or (an.contrato is not null and an.meses_faturamento is not null and not (extract(month from a.competencia)::int = any (an.meses_faturamento)))) as pre_nota_enviada, (coalesce(ad.faturado, false) or (an.contrato is not null and an.meses_faturamento is not null and not (extract(month from a.competencia)::int = any (an.meses_faturamento)))) as faturado,
       ad.conferido_por, ad.conferido_em, ad.pre_nota_por, ad.pre_nota_em, ad.faturado_por, ad.faturado_em, ad.nota as andamento_nota,
       ag2.valor as ajuste_geral, ag2.motivo as ajuste_geral_motivo
  from agg a
  left join public.fat_ajuste_contrato ag2 on ag2.competencia = a.competencia and ag2.contrato = a.contrato
  left join (select distinct competencia from public.fat_linhas) la on la.competencia = (a.competencia - interval '1 month')::date
  left join public.fat_andamento ad on ad.competencia = a.competencia and ad.contrato = a.contrato
  left join public.anuais_contratos an on an.contrato = a.contrato and an.situacao = 'Ativo'
  left join public.contratos k on k.numero = a.contrato
  left join public.clientes cl on cl.cnpj = k.cnpj
  left join prova p  on p.competencia = a.competencia and p.contrato = a.contrato
  left join prova pa on pa.competencia = (a.competencia - interval '1 month')::date and pa.contrato = a.contrato;

create or replace function public.fn_fat_vinculos(p_competencia date) returns table (
  contrato text,
  emitido numeric, qtd_titulos int, notas text,
  anual_total numeric, anual_faturado boolean, anual_valor_faturado numeric, anual_alerta text,
  ren_competencia date, ren_status text, ren_valor_antigo numeric, ren_valor_novo numeric, ren_indice text, ren_taxa numeric, ren_isento boolean, ren_nova_vigencia date,
  ren_reajuste_pct numeric, ren_reajuste_aplicado boolean, ren_reajuste_aplicado_em timestamptz,
  conc_id bigint, conc_tipo text, conc_pct numeric, conc_inicio date, conc_fim date, conc_situacao text, conc_qtd int, desconto_itens_pct numeric,
  analise_critica text, analise_variacao numeric, analise_conferido boolean, analise_motivo text,
  lancado_sugerido boolean,
  alertas text[], revisados jsonb)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  -- o faturamento do mês só roda no dia 1: antes de haver título emitido no mês, “lançado sem título” e “crítica na análise” não fazem sentido
  fatu as (select exists (select 1 from public.titulos t where t.numero_contrato is not null and t.emissao >= (select comp from c) and t.emissao < ((select comp from c) + interval '1 month')::date and t.situacao not ilike 'cancel%') as iniciado),
  v as (select x.* from public.vw_fat_contratos x where x.competencia = (select comp from c)),
  em as (
    select t.numero_contrato as contrato, round(sum(t.valor_conta), 2) as emitido, count(*)::int as qtd, string_agg(distinct nullif(t.nota_fiscal, ''), ', ') as notas
      from public.titulos t
     where t.numero_contrato is not null and t.emissao >= (select comp from c) and t.emissao < ((select comp from c) + interval '1 month')::date and t.situacao not ilike 'cancel%'
     group by t.numero_contrato),
  an as (select a.contrato, a.total_calculado, a.faturado, a.valor_faturado, a.alerta from public.fn_anuais_mes(p_competencia) a),
  ren as (
    select distinct on (r.numero_contrato) r.numero_contrato as contrato, r.competencia, r.status, r.valor_antigo, r.valor_novo, r.indice, r.taxa, r.isento_reajuste, r.nova_vigencia
      from public.vw_renovacao_pipeline r
     where r.competencia <= (select comp from c) and r.competencia >= ((select comp from c) - interval '12 months')::date
     order by r.numero_contrato, r.competencia desc),
  rj as (select r.contrato, r.ciclo_competencia, r.aplicado_em from public.fat_reajustes_aplicados r),
  cnpjs as (select k.numero as contrato, k.cnpj from public.contratos k join v on v.contrato = k.numero),
  anf as (select a.cnpj, a.critica, a.variacao, a.conferido, a.motivo from public.fn_analise_faturamento(p_competencia) a),
  conc as (
    select distinct on (z.contrato) z.contrato, z.id, z.tipo, z.pct, z.mes_inicio, z.mes_fim, z.situacao
      from (select cn.contrato, x.id, x.tipo, x.pct, x.mes_inicio, x.mes_fim, x.situacao
              from cnpjs cn
              join public.vw_concessoes x on (x.contrato = cn.contrato or (x.contrato is null and x.cnpj = cn.cnpj and (select count(*) from cnpjs c2 where c2.cnpj = cn.cnpj) = 1))
             where x.situacao in ('aprovada', 'finalizada') and x.mes_inicio <= (select comp from c) and x.mes_fim >= (select comp from c)) z
     order by z.contrato, z.pct desc, z.id desc),
  conc_n as (select z.contrato, count(*)::int as n from (
    select cn.contrato from cnpjs cn join public.vw_concessoes x on (x.contrato = cn.contrato or (x.contrato is null and x.cnpj = cn.cnpj and (select count(*) from cnpjs c2 where c2.cnpj = cn.cnpj) = 1))
     where x.situacao in ('aprovada', 'finalizada') and x.mes_inicio <= (select comp from c) and x.mes_fim >= (select comp from c)) z group by z.contrato),
  di as (
    select u.contrato, max(u.pct) as pct from (
      select i.contrato, i.desconto_pct as pct from public.fat_itens i, c
       where i.status in ('ATIVO', 'SUSPENSO') and i.contrato is not null and i.desconto_pct is not null
         and c.comp >= coalesce(date_trunc('month', i.desconto_inicio)::date, c.comp) and (i.desconto_fim is null or c.comp <= i.desconto_fim)
      union all
      select t.contrato, t.desconto_pct from public.contrato_servicos t, c
       where t.desconto_pct is not null and c.comp >= coalesce(date_trunc('month', t.desconto_inicio)::date, c.comp) and (t.desconto_fim is null or c.comp <= t.desconto_fim)) u
     group by u.contrato),
  rv as (select r.contrato, r.alerta, r.status, r.nota, r.por_nome, r.em from public.fat_vinculo_revisoes r where r.competencia = (select comp from c)),
  x as (
    select v.contrato as contrato, v.faturado as lancado_flag, v.anual, v.anual_fatura_no_mes, v.valor_novo,
           em.emitido, em.qtd, em.notas,
           an.contrato as an_contrato, an.total_calculado, an.faturado as an_faturado, an.valor_faturado, an.alerta as an_alerta,
           ren.competencia as ren_comp, ren.status as ren_status, ren.valor_antigo, ren.valor_novo as ren_valor_novo, ren.indice, ren.taxa, ren.isento_reajuste, ren.nova_vigencia,
           rj.aplicado_em as rj_em, (rj.contrato is not null) as rj_aplicado,
           conc.id as conc_id, conc.tipo, conc.pct, conc.mes_inicio, conc.mes_fim, conc.situacao as conc_situacao, coalesce(conc_n.n, 0) as conc_qtd, di.pct as di_pct,
           anf.critica, anf.variacao, anf.conferido as anf_conferido, anf.motivo as anf_motivo,
           (not v.faturado and em.emitido is not null and v.valor_novo > 0 and abs(em.emitido - v.valor_novo) <= 1 and (not v.anual or v.anual_fatura_no_mes)) as sugerido,
           array_remove(array[
             case when v.faturado and em.emitido is null and (select iniciado from fatu) then 'lancado_sem_titulo' end,
             case when v.anual_fatura_no_mes and an.contrato is not null and abs(v.valor_novo - an.total_calculado) > 1 then 'anual_diverge' end,
             case when v.anual_fatura_no_mes and not coalesce(an.faturado, false) then 'anual_nao_faturado' end,
             case when ren.competencia = (select comp from c) and ren.status <> 'renovado' then 'renovacao_pendente' end,
             case when ren.status = 'renovado' and ren.competencia >= ((select comp from c) - interval '2 months')::date and v.etapa in ('Constantes', 'Pré-notas') and abs(v.valor_novo - ren.valor_novo) > 1 then 'renovacao_valor_diferente' end,
             case when ren.status = 'renovado' and ren.competencia >= ((select comp from c) - interval '1 month')::date and abs(coalesce(ren.valor_novo, ren.valor_antigo) - ren.valor_antigo) > 0.01 and rj.contrato is null then 'reajuste_nao_aplicado' end,
             case when conc.id is not null and (di.pct is null or di.pct < conc.pct - 0.0005) then 'concessao_nao_aplicada' end,
             case when di.pct is not null and conc.id is null then 'desconto_sem_concessao' end,
             case when anf.critica is not null and not anf.conferido and (select iniciado from fatu) then 'analise_critica' end
           ], null) as brutos
      from v
      left join em on em.contrato = v.contrato
      left join an on an.contrato = v.contrato
      left join ren on ren.contrato = v.contrato
      left join rj on rj.contrato = ren.contrato and rj.ciclo_competencia = ren.competencia
      left join conc on conc.contrato = v.contrato
      left join conc_n on conc_n.contrato = v.contrato
      left join di on di.contrato = v.contrato
      left join cnpjs on cnpjs.contrato = v.contrato
      left join anf on anf.cnpj = cnpjs.cnpj)
  select x.contrato,
         x.emitido, x.qtd, x.notas,
         x.total_calculado, x.an_faturado, x.valor_faturado, x.an_alerta,
         x.ren_comp, x.ren_status, x.valor_antigo, x.ren_valor_novo, x.indice, x.taxa, x.isento_reajuste, x.nova_vigencia,
         case when x.valor_antigo > 0 and x.ren_valor_novo is not null then round(x.ren_valor_novo / x.valor_antigo - 1, 6) end, x.rj_aplicado, x.rj_em,
         x.conc_id, x.tipo, x.pct, x.mes_inicio, x.mes_fim, x.conc_situacao, x.conc_qtd, x.di_pct,
         x.critica, x.variacao, x.anf_conferido, x.anf_motivo,
         x.sugerido,
         coalesce((select array_agg(a) from unnest(x.brutos) a where not exists (select 1 from rv where rv.contrato = x.contrato and rv.alerta = a)), '{}'::text[]),
         coalesce((select jsonb_agg(jsonb_build_object('alerta', rv.alerta, 'status', rv.status, 'nota', rv.nota, 'por', rv.por_nome, 'em', rv.em) order by rv.alerta)
                     from rv where rv.contrato = x.contrato and rv.alerta = any (x.brutos)), '[]'::jsonb)
    from x
   order by x.contrato
$$;

grant execute on function public.fn_fat_vinculos(date) to authenticated;
notify pgrst, 'reload schema';
select public.registrar_versao(170, 'calculo_sem_comparar_com_omie');

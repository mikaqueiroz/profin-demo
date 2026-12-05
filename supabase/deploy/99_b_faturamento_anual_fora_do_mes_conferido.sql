-- ProFin — atualização 0100 (faturamento: contrato anual fora do mês de faturamento fica conferido e lançado, valor R$ 0,00). Para bancos que JÁ rodaram 0099. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0100 — Faturamento: contrato anual fora do mês de faturamento fica conferido e lançado, com valor R$ 0,00 no mês.
-- No mês em que o contrato anual não fatura, ele aparece no relatório mensal com valor R$ 0,00 e com a conferência, a pré-nota e o lançamento já marcados (andamento virtual,
-- sem gravar nada: fn_fat_andamento junta o que a pessoa marcou com o virtual; vw_fat_contratos traz o contrato com os três marcados). No mês de faturamento volta ao fluxo normal.
-- Pode ser rodado de novo sem erro.

create or replace view public.vw_fat_contratos with (security_invoker = true) as
with prova as (
  select h.competencia, h.contrato, max(h.prova_real) as prova_real
    from public.fat_hist h where h.origem = 'planilha' and h.prova_real > 0 group by h.competencia, h.contrato
), agg as (
  select v.competencia, v.contrato,
         max(v.empresa) as empresa,
         min(case when v.projeto_omie ilike 'const%' then 1 when v.projeto_omie ilike 'valida%' or v.projeto_omie ilike 'projeto 30%' then 2 when v.projeto_omie ilike 'vari%' then 3 when v.projeto_omie ilike 'pre%' then 4 else 5 end) as etapa_ord,
         count(*) filter (where v.cobra) as linhas_cobrando,
         round(coalesce(sum(v.valor_final) filter (where v.cobra), 0), 2) as valor_novo,
         round(coalesce(sum(v.valor_ant), 0), 2) as valor_anterior,
         round(coalesce(sum(v.valor_planilha), 0), 2) as valor_planilha,
         count(*) filter (where v.alteracao is not null) as qtd_alteradas,
         count(*) filter (where v.alteracao = 'faixa') as qtd_faixa,
         count(*) filter (where v.alteracao = 'valor') as qtd_valor,
         count(*) filter (where v.alteracao = 'novo') as qtd_novos,
         count(*) filter (where v.alteracao = 'removido') as qtd_removidos,
         count(*) filter (where v.pendente_manual) as pendentes_manuais,
         round(coalesce(sum(v.valor_calc) filter (where v.pendente_manual), 0), 2) as referencia_manual
    from public.vw_fat_linhas v
   where v.contrato is not null and (v.cobra or v.alteracao is not null or exists (select 1 from public.anuais_contratos x where x.contrato = v.contrato and x.situacao = 'Ativo' and x.meses_faturamento is not null and not (extract(month from v.competencia)::int = any (x.meses_faturamento))))
   group by v.competencia, v.contrato
)
select a.competencia, a.contrato,
       coalesce(cl.nome_fantasia, cl.razao_social, a.empresa) as cliente, k.cnpj,
       a.linhas_cobrando, a.valor_novo, a.valor_anterior, k.valor_mensal as valor_omie, k.situacao as situacao_omie,
       a.valor_planilha, p.prova_real, pa.prova_real as prova_anterior,
       coalesce(k.valor_mensal, case when la.competencia is not null then nullif(a.valor_anterior, 0) end, pa.prova_real, nullif(a.valor_anterior, 0)) as valor_referencia,
       case when k.valor_mensal is not null then 'Omie' when la.competencia is not null and nullif(a.valor_anterior, 0) is not null then 'Cálculo do mês anterior no ProFin' when pa.prova_real is not null then 'Prova real do mês anterior' when a.valor_anterior > 0 then 'Soma das linhas do mês anterior' end as fonte_referencia,
       a.qtd_alteradas, a.qtd_faixa, a.qtd_valor, a.qtd_novos, a.qtd_removidos, a.pendentes_manuais, a.referencia_manual,
       round(a.valor_novo - coalesce(k.valor_mensal, case when la.competencia is not null then nullif(a.valor_anterior, 0) end, pa.prova_real, nullif(a.valor_anterior, 0), 0), 2) as diferenca_referencia,
       round(a.valor_novo - coalesce(p.prova_real, 0), 2) as diferenca_prova,
       case a.etapa_ord when 1 then 'Constantes' when 2 then 'Validação' when 3 then 'Variáveis' when 4 then 'Pré-notas' else 'Sem projeto' end as etapa,
       (an.contrato is not null) as anual,
       (an.contrato is not null and extract(month from a.competencia)::int = any(an.meses_faturamento)) as anual_fatura_no_mes,
       (coalesce(ad.conferido, false) or (an.contrato is not null and an.meses_faturamento is not null and not (extract(month from a.competencia)::int = any (an.meses_faturamento)))) as conferido, (coalesce(ad.pre_nota_enviada, false) or (an.contrato is not null and an.meses_faturamento is not null and not (extract(month from a.competencia)::int = any (an.meses_faturamento)))) as pre_nota_enviada, (coalesce(ad.faturado, false) or (an.contrato is not null and an.meses_faturamento is not null and not (extract(month from a.competencia)::int = any (an.meses_faturamento)))) as faturado,
       ad.conferido_por, ad.conferido_em, ad.pre_nota_por, ad.pre_nota_em, ad.faturado_por, ad.faturado_em, ad.nota as andamento_nota
  from agg a
  left join (select distinct competencia from public.fat_linhas) la on la.competencia = (a.competencia - interval '1 month')::date
  left join public.fat_andamento ad on ad.competencia = a.competencia and ad.contrato = a.contrato
  left join public.anuais_contratos an on an.contrato = a.contrato and an.situacao = 'Ativo'
  left join public.contratos k on k.numero = a.contrato
  left join public.clientes cl on cl.cnpj = k.cnpj
  left join prova p  on p.competencia = a.competencia and p.contrato = a.contrato
  left join prova pa on pa.competencia = (a.competencia - interval '1 month')::date and pa.contrato = a.contrato;

-- Andamento (conferido / pré-nota / lançado) de cada contrato no mês: o que a pessoa marcou e, para o contrato ANUAL fora do mês de faturamento, o andamento “virtual”: conferido, pré-nota e
-- lançado, com valor R$ 0,00 no mês (ele só é calculado e conferido no mês de faturamento). Marcação real sempre vale mais que a virtual.
create or replace function public.fn_fat_andamento(p_competencia date) returns table (
  competencia date, contrato text, conferido boolean, conferido_por text, conferido_em timestamptz, pre_nota_enviada boolean, pre_nota_por text, pre_nota_em timestamptz,
  faturado boolean, faturado_por text, faturado_em timestamptz, nota text)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp)
  select ad.competencia, ad.contrato, ad.conferido, ad.conferido_por, ad.conferido_em, ad.pre_nota_enviada, ad.pre_nota_por, ad.pre_nota_em, ad.faturado, ad.faturado_por, ad.faturado_em, ad.nota
    from public.fat_andamento ad, c where ad.competencia = c.comp
  union all
  select c.comp, a.contrato, true, 'Contrato anual', null::timestamptz, true, 'Contrato anual', null::timestamptz, true, 'Contrato anual', null::timestamptz, 'Contrato anual fora do mês de faturamento: conferido e lançado, valor R$ 0,00 no mês'
    from c, public.anuais_contratos a
   where a.situacao = 'Ativo' and a.meses_faturamento is not null and not (extract(month from c.comp)::int = any (a.meses_faturamento))
     and not exists (select 1 from public.fat_andamento x where x.competencia = c.comp and x.contrato = a.contrato)
   order by 2
$$;

notify pgrst, 'reload schema';

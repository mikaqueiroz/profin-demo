-- ProFin — atualização 0172 (o cálculo só se compara ao que o contrato já faturou, pela Análise de faturamento). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0172 — O cálculo só se compara ao que o contrato JÁ FATUROU, pela Análise de faturamento.
-- A 0170 tirou o valor do Omie da referência do cálculo e deixou o cálculo do mês anterior. Agora a referência (e a diferença para ela) é o valor efetivamente faturado do contrato no mês anterior:
-- a soma dos títulos emitidos com o número do contrato (sem os cancelados e só faturamento operacional), a mesma base da Análise de faturamento.
--   • Contrato que não faturou no mês anterior (novo, anual fora do mês, primeiro faturamento) fica sem referência e com diferença zero: não há com o que comparar, então não vira divergência.
--   • valor_anterior (cálculo do mês anterior, usado na identificação de valor/faixa alterados) não muda.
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
       fa.faturado as valor_referencia,
       case when fa.faturado is not null then 'Faturado no mês anterior (títulos emitidos, como na Análise de faturamento)' end as fonte_referencia,
       a.qtd_alteradas, a.qtd_faixa, a.qtd_valor, a.qtd_novos, a.qtd_removidos, a.pendentes_manuais, a.referencia_manual,
       case when fa.faturado is not null then round(a.valor_novo - fa.faturado, 2) else 0 end as diferenca_referencia,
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
  left join lateral (
    select round(sum(t.valor_conta), 2) as faturado
      from public.titulos t
     where t.numero_contrato = a.contrato and t.emissao >= (a.competencia - interval '1 month')::date and t.emissao < a.competencia
       and lower(t.situacao) not like '%cancelad%' and public.fn_categoria_operacional(t.categoria)
    having sum(t.valor_conta) is not null and sum(t.valor_conta) <> 0
  ) fa on true
  left join public.clientes cl on cl.cnpj = k.cnpj
  left join prova p  on p.competencia = a.competencia and p.contrato = a.contrato
  left join prova pa on pa.competencia = (a.competencia - interval '1 month')::date and pa.contrato = a.contrato;

notify pgrst, 'reload schema';
select public.registrar_versao(172, 'calculo_compara_so_com_o_faturado');

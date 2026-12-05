-- ProFin — atualização 0115 (medições: o extrato considera os aferidores (kits do contrato) e os valores por contrato). Para bancos que JÁ rodaram 0114. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0115 — Medições: o extrato passa a considerar os aferidores (kits) e os valores por contrato.
-- Antes o extrato ligava a empresa às linhas do cálculo pelo NOME da empresa. Os kits do contrato (aferidores) e os valores de contrato ficam sem unidade e com o nome do cliente do Omie,
-- então não casavam com o nome da empresa do Opslog e saíam do extrato. Agora o extrato parte dos CONTRATOS da empresa (os contratos dos itens das unidades dela) e traz:
--   • as linhas das unidades da empresa, como antes;
--   • os kits do contrato (aferidores): uma linha por valor de kit, com o preço, a quantidade de kits e o total, na unidade “Contrato NÚMERO” (kits de preços diferentes não se misturam);
--   • os valores de Validação: o valor geral do contrato (uma linha só, “Valor do contrato (validação)”) ou o valor de cada serviço validado (“serviço (validação)”).
-- O total do extrato de cada contrato é o mesmo valor calculado do contrato (valor novo do relatório do contrato). Pode ser rodado de novo sem erro.

create or replace function public.fn_medicao_extrato(p_competencia date, p_empresas text[]) returns table (
  unidade text, servico text, modo text, valor numeric, qtd_kit numeric, qtd_placas numeric, total numeric)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  nomes as (select lower(trim(x)) as n from unnest(coalesce(p_empresas, '{}'::text[])) x),
  cods as (select distinct u.cod_empresa from public.fat_uso u where u.competencia = (select comp from c) and lower(trim(u.empresa)) in (select n from nomes)),
  -- contratos da empresa: os dos itens das unidades dela (kits do contrato não entram aqui, porque o nome deles é o do cliente no Omie)
  ctr as (
    select distinct i.contrato from public.fat_itens i
     where i.contrato is not null and not i.kit_contrato and (lower(trim(i.empresa)) in (select n from nomes) or i.cod_empresa in (select cod_empresa from cods))),
  ger as (select g.contrato, g.valor from public.fat_ajuste_contrato g where g.competencia = (select comp from c) and g.contrato in (select contrato from ctr)),
  srv as (select s.contrato, s.codigo_produto, s.valor from public.fat_ajuste_servico s
           where s.competencia = (select comp from c) and s.contrato in (select contrato from ctr) and s.contrato not in (select contrato from ger)),
  l as (
    select v.contrato, case when v.cod_unidade is null then 'Contrato ' || v.contrato else coalesce(nullif(trim(v.unidade), ''), 'Contrato ' || v.contrato) end as unidade,
           coalesce(v.produto, v.codigo_produto, '(sem nome)') as servico, v.modo, coalesce(v.placas, 0) as placas, coalesce(v.valor_final, 0) as total,
           i.kit_qtd, i.placa_fixo, i.kit_valor
      from public.vw_fat_linhas v join public.fat_itens i on i.id = v.item_id
     where v.competencia = (select comp from c) and v.cobra and v.contrato in (select contrato from ctr)
       and (v.cod_unidade is null or lower(trim(v.empresa)) in (select n from nomes) or v.cod_empresa in (select cod_empresa from cods))
       and (v.ref_item_id is null or v.ref_item_id = v.item_id)
       and v.contrato not in (select contrato from ger)
       and not exists (select 1 from srv s where s.contrato = v.contrato and s.codigo_produto is not distinct from v.codigo_produto)),
  linhas as (
    -- preço unitário: por placa ou por kit quando o serviço é assim; nos demais modos é o próprio total. Preços diferentes no mesmo serviço ficam em linhas separadas.
    select l.unidade, l.servico, l.modo,
           case when l.modo = 'PLACA-FIXO' then (case when sum(l.placas) > 0 then round(sum(l.total) / sum(l.placas), 2) else coalesce(max(l.placa_fixo), 0) end)
                when l.modo = 'POR KIT' then (case when sum(coalesce(l.kit_qtd, 0)) > 0 then round(sum(l.total) / sum(l.kit_qtd), 2) else coalesce(max(l.kit_valor), 0) end)
                else round(sum(l.total), 2) end as valor,
           case when l.modo = 'POR KIT' then sum(coalesce(l.kit_qtd, 0)) end as qtd_kit,
           sum(l.placas) as qtd_placas, round(sum(l.total), 2) as total
      from l group by l.unidade, l.servico, l.modo, case when l.modo = 'PLACA-FIXO' then l.placa_fixo when l.modo = 'POR KIT' then l.kit_valor end),
  validado as (
    select 'Contrato ' || g.contrato as unidade, 'Valor do contrato (validação)' as servico, 'VALIDAÇÃO' as modo, g.valor as valor, null::numeric as qtd_kit, null::numeric as qtd_placas, g.valor as total from ger g
    union all
    select 'Contrato ' || s.contrato, coalesce((select max(i.produto) from public.fat_itens i where i.contrato = s.contrato and i.codigo_produto = s.codigo_produto), s.codigo_produto, 'Serviço') || ' (validação)', 'VALIDAÇÃO', s.valor, null, null, s.valor from srv s)
  select x.unidade, x.servico, x.modo, x.valor, x.qtd_kit, x.qtd_placas, x.total
    from (select * from linhas union all select * from validado) x
   order by x.unidade, x.servico, x.modo, x.valor
$$;

notify pgrst, 'reload schema';

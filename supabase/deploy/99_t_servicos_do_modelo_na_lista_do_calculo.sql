-- ProFin — atualização 0118 (cálculo: a lista de serviços do contrato mostra também os serviços que estão só no cadastro do contrato). Para bancos que JÁ rodaram 0117. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0118 — Cálculo de faturamento: a lista de serviços do contrato passa a mostrar também os serviços que estão só no cadastro do contrato.
-- Antes, a aba “Serviços” do contrato no cálculo (fn_fat_contrato_servicos) só listava serviços que já tinham itens nas unidades: o contrato novo, sem unidades, parecia ter só o aferidor
-- (os demais serviços estavam no cadastro do contrato, visíveis só na ficha). Agora eles aparecem na lista, marcados como “modelo” (coluna origem), sem entrar no valor calculado até haver unidades.
-- Muda o retorno da função (nova coluna origem). Pode ser rodado de novo sem erro.

drop function if exists public.fn_fat_contrato_servicos(date, text);
create or replace function public.fn_fat_contrato_servicos(p_competencia date, p_contrato text) returns table (
  codigo_produto text, produto text, modo text, itens_ativos int, itens_suspensos int, itens_total int, unidades int, placas int, soma_grupo boolean,
  preco jsonb, faixa text, valor numeric, memoria text, origem text)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  its as (select i.* from public.fat_itens i where i.contrato = p_contrato),
  uni as (
    select a.codigo_produto,
           count(*)::int as unidades,
           coalesce(sum(case when a.codigo_produto = 'SRV00028' then coalesce(us.multas_placas, us.placas)
                             when a.codigo_produto in ('SRV00029', 'SRV00030', 'SRV00031') then coalesce(us.multas_indicacoes, 0)
                             else us.placas end), 0)::int as placas
      from (select distinct codigo_produto, cod_empresa, cod_unidade from its where status = 'ATIVO' and cod_unidade is not null) a
      left join public.fat_uso us on us.competencia = (select comp from c) and us.cod_empresa = a.cod_empresa and us.cod_unidade = a.cod_unidade
     group by a.codigo_produto),
  ref as (
    select distinct on (i.codigo_produto) i.*
      from its i where i.status in ('ATIVO', 'SUSPENSO')
     order by i.codigo_produto, (i.status <> 'ATIVO'), (i.fx1_valor is null and i.valor_fixo is null and i.placa_fixo is null and i.kit_valor is null), i.id),
  val as (
    select l.codigo_produto, sum(l.valor_final) filter (where l.cobra) as valor
      from public.vw_fat_linhas l where l.competencia = (select comp from c) and l.contrato = p_contrato group by l.codigo_produto),
  lr as (
    select distinct on (l.codigo_produto) l.codigo_produto, l.faixa, l.memoria
      from public.vw_fat_linhas l join ref r on r.id = l.item_id where l.competencia = (select comp from c) order by l.codigo_produto)
  select * from (
  select g.codigo_produto, max(g.produto), (array_agg(g.modo order by (g.status <> 'ATIVO'), g.id) filter (where g.status in ('ATIVO', 'SUSPENSO')))[1],
         (count(*) filter (where g.status = 'ATIVO'))::int, (count(*) filter (where g.status = 'SUSPENSO'))::int, count(*)::int, coalesce(max(uni.unidades), 0), coalesce(max(uni.placas), 0),
         coalesce(bool_or(g.soma_grupo) filter (where g.status = 'ATIVO'), false),
         max(jsonb_build_object('valor_fixo', ref.valor_fixo, 'placa_fixo', ref.placa_fixo, 'kit_valor', ref.kit_valor, 'kit_qtd', ref.kit_qtd,
                                'fx1_qtd', ref.fx1_qtd, 'fx1_valor', ref.fx1_valor, 'fx2_qtd', ref.fx2_qtd, 'fx2_valor', ref.fx2_valor, 'fx3_qtd', ref.fx3_qtd, 'fx3_valor', ref.fx3_valor,
                                'fx4_qtd', ref.fx4_qtd, 'fx4_valor', ref.fx4_valor, 'fx5_qtd', ref.fx5_qtd, 'fx5_valor', ref.fx5_valor, 'faixa_modo', ref.faixa_modo, 'faixa1_por_placa', ref.faixa1_por_placa, 'desconto_pct', ref.desconto_pct,
                                'desconto_inicio', ref.desconto_inicio, 'desconto_fim', ref.desconto_fim)::text)::jsonb,
         max(lr.faixa), max(val.valor), max(lr.memoria), 'cadastro'::text
    from its g
    left join uni on uni.codigo_produto is not distinct from g.codigo_produto
    left join ref on ref.codigo_produto is not distinct from g.codigo_produto
    left join val on val.codigo_produto is not distinct from g.codigo_produto
    left join lr  on lr.codigo_produto is not distinct from g.codigo_produto
   group by g.codigo_produto
  ) a
  -- serviços que o contrato tem no cadastro (modelo) e ainda não têm itens nas unidades: aparecem na lista, sem entrar no valor calculado
  union all
  select t.codigo_produto, t.produto, t.modo, 0, 0, 0, 0, 0, false,
         jsonb_build_object('valor_fixo', t.valor_fixo, 'placa_fixo', t.placa_fixo, 'fx1_qtd', t.fx1_qtd, 'fx1_valor', t.fx1_valor, 'fx2_qtd', t.fx2_qtd, 'fx2_valor', t.fx2_valor, 'fx3_qtd', t.fx3_qtd, 'fx3_valor', t.fx3_valor,
                            'fx4_qtd', t.fx4_qtd, 'fx4_valor', t.fx4_valor, 'fx5_qtd', t.fx5_qtd, 'fx5_valor', t.fx5_valor, 'faixa_modo', t.faixa_modo, 'faixa1_por_placa', t.faixa1_por_placa, 'desconto_pct', t.desconto_pct,
                            'desconto_inicio', t.desconto_inicio, 'desconto_fim', t.desconto_fim),
         null::text, null::numeric, 'Serviço do cadastro do contrato, ainda sem unidades: não entra no valor calculado até haver unidades.', 'modelo'::text
    from public.contrato_servicos t
   where t.contrato = p_contrato and not exists (select 1 from its i where i.codigo_produto = t.codigo_produto)
  order by 1
$$;

notify pgrst, 'reload schema';
select public.registrar_versao(118, 'servicos_do_modelo_na_lista_do_calculo');

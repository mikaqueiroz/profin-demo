-- ProFin — atualização 0179 (janela "Como fica no Omie": o contrato do ProFin do jeito que o Omie lança). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0179 — Janela “Como fica no Omie”: o contrato do ProFin mostrado do jeito que o Omie lança (cabeçalho do contrato + lista de serviços com descrição, quantidade, valor unitário,
-- desconto e valor total + totais). fn_contrato_como_omie(contrato, competência) devolve um JSON { cabecalho, linhas, totais } a partir do cálculo do mês:
--   • VALOR FIXO: 1 × valor; PLACA-FIXO: placas × valor da placa; POR KIT: kits × valor do kit;
--   • PLACA-FAIXA: o Omie lança uma linha “ATÉ N PLACAS” (piso, quantidade 1) e, quando passou do piso, “PLACA ADICIONAL” (placas que excedem × valor da faixa seguinte); no modelo em que a faixa
--     substitui o piso, uma linha só (piso 1 × valor ou todas as placas × valor da faixa);
--   • desconto: o que o cálculo descontou do valor cheio da linha; ajuste do cálculo (valor acima do cheio) aparece como “Ajuste do cálculo”;
--   • contrato anual no mês de faturamento: uma linha “Anuidade” com o valor da aba Contratos anuais;
--   • implantação (cobrança única) não entra: o contrato recorrente do Omie não a traz.
-- O total das linhas é sempre o valor calculado do contrato no mês. Só leitura. Pode ser rodado de novo sem erro.

create or replace function public.fn_contrato_como_omie(p_numero text, p_competencia date) returns jsonb
language plpgsql stable set search_path = public as $$
declare v_comp date := date_trunc('month', p_competencia)::date; v_cab jsonb; v_lin jsonb; v_anual boolean;
begin
  select jsonb_build_object('contrato', k.numero, 'cliente', coalesce(cl.nome_fantasia, cl.razao_social), 'cnpj', k.cnpj, 'situacao', k.situacao, 'tipo_faturamento', k.tipo_faturamento,
                            'vigencia_inicial', k.vigencia_inicial, 'vigencia_final', k.vigencia_final, 'dia_faturamento', k.dia_faturamento, 'projeto_omie', pj.projeto_omie)
    into v_cab
    from public.contratos k left join public.clientes cl on cl.cnpj = k.cnpj left join public.fat_contrato_projeto pj on pj.contrato = k.numero
   where k.numero = p_numero;
  if v_cab is null then raise exception 'Contrato % não encontrado.', p_numero; end if;

  select exists (select 1 from public.anuais_contratos a where a.contrato = p_numero and a.situacao = 'Ativo' and a.meses_faturamento is not null and a.valor_total is not null
                    and extract(month from v_comp)::int = any (a.meses_faturamento)) into v_anual;

  if v_anual then
    select coalesce(jsonb_agg(jsonb_build_object('codigo_produto', null, 'descricao', 'Anuidade do contrato (Contratos anuais)', 'quantidade', 1, 'valor_unitario', s.v, 'desconto', 0, 'valor_total', s.v)), '[]'::jsonb)
      into v_lin from (select round(coalesce(sum(l.valor_final) filter (where l.cobra), 0), 2) as v from public.vw_fat_linhas l
                        where l.competencia = v_comp and l.contrato = p_numero and l.codigo_produto is distinct from 'IMPLANTACAO') s where s.v <> 0;
  else
    with ln as (
      select l.item_id, l.codigo_produto, coalesce(l.produto, l.codigo_produto) as produto, l.modo, l.faixa, coalesce(l.placas, 0) as placas, l.valor_final,
             i.valor_fixo, i.placa_fixo, i.kit_valor, i.kit_qtd, coalesce(i.faixa_modo, 'SUBSTITUI') as faixa_modo,
             i.fx1_qtd, i.fx1_valor, i.fx2_qtd, i.fx2_valor, i.fx3_qtd, i.fx3_valor, i.fx4_qtd, i.fx4_valor, i.fx5_qtd, i.fx5_valor
        from public.vw_fat_linhas l join public.fat_itens i on i.id = l.item_id
       where l.competencia = v_comp and l.contrato = p_numero and l.cobra and coalesce(l.valor_final, 0) <> 0 and l.codigo_produto is distinct from 'IMPLANTACAO'),
    fx as (
      select ln.item_id, f.n, f.qtd, f.valor,
             coalesce(lag(f.qtd) over w, 0) as ant, (lead(f.n) over w is null) as ultima
        from ln cross join lateral (values (1, ln.fx1_qtd, ln.fx1_valor), (2, ln.fx2_qtd, ln.fx2_valor), (3, ln.fx3_qtd, ln.fx3_valor), (4, ln.fx4_qtd, ln.fx4_valor), (5, ln.fx5_qtd, ln.fx5_valor)) f(n, qtd, valor)
       where ln.modo = 'PLACA-FAIXA' and f.valor is not null and f.qtd is not null
      window w as (partition by ln.item_id order by f.n)),
    rws as (
      -- valor fixo
      select ln.item_id, ln.codigo_produto, 1 as sub, ln.produto as descricao, 1::numeric as qtd, round(coalesce(ln.valor_fixo, 0), 2) as unit from ln where ln.modo = 'VALOR FIXO'
      union all
      -- placa fixa (e faixa sem piso cadastrado, que o cálculo trata como placa fixa)
      select ln.item_id, ln.codigo_produto, 1, ln.produto, ln.placas, ln.placa_fixo from ln
       where ln.modo = 'PLACA-FIXO' or (ln.modo = 'PLACA-FAIXA' and ln.fx1_valor is null and coalesce(ln.placa_fixo, 0) > 0)
      union all
      -- kit
      select ln.item_id, ln.codigo_produto, 1, ln.produto, coalesce(ln.kit_qtd, 0), coalesce(ln.kit_valor, 0) from ln where ln.modo = 'POR KIT'
      union all
      -- faixa adicional: piso
      select ln.item_id, ln.codigo_produto, 1, ln.produto || ' - ATÉ ' || f.qtd::int || ' PLACAS', 1::numeric, round(f.valor, 2)
        from ln join fx f on f.item_id = ln.item_id and f.n = 1 where ln.modo = 'PLACA-FAIXA' and ln.faixa_modo = 'ADICIONAL'
      union all
      -- faixa adicional: placas que excedem
      select ln.item_id, ln.codigo_produto, 10 + f.n, ln.produto || ' - PLACA ADICIONAL' || case when (select count(*) from fx y where y.item_id = ln.item_id and y.n >= 2) > 1 then ' (FAIXA ' || f.n || ')' else '' end,
             greatest(0, case when f.ultima then ln.placas else least(ln.placas, f.qtd) end - f.ant), f.valor
        from ln join fx f on f.item_id = ln.item_id and f.n >= 2 where ln.modo = 'PLACA-FAIXA' and ln.faixa_modo = 'ADICIONAL'
         and greatest(0, case when f.ultima then ln.placas else least(ln.placas, f.qtd) end - f.ant) > 0
      union all
      -- faixa que substitui: a faixa em que as placas caíram
      select ln.item_id, ln.codigo_produto, 1, ln.produto || ' - ATÉ ' || f.qtd::int || ' PLACAS', case when f.n = 1 then 1::numeric else ln.placas end, round(f.valor, 2)
        from ln join fx f on f.item_id = ln.item_id and 'FX' || f.n = ln.faixa where ln.modo = 'PLACA-FAIXA' and ln.faixa_modo <> 'ADICIONAL'
    ),
    bruto as (select r.item_id, round(sum(round(r.qtd * r.unit, 2)), 2) as b, max(r.sub) as ult from rws r group by r.item_id),
    -- linhas sem decomposição (modo que o cálculo faz de outro jeito, ex.: colaborador): uma linha com o valor calculado
    sem as (select ln.item_id, ln.codigo_produto, 1 as sub, ln.produto as descricao, 1::numeric as qtd, round(ln.valor_final, 2) as unit from ln where not exists (select 1 from rws r where r.item_id = ln.item_id)),
    todas as (select * from rws union all select * from sem),
    dif as (
      select ln.item_id, ln.codigo_produto, ln.produto, round(ln.valor_final - coalesce(b.b, ln.valor_final), 2) as d, coalesce(b.ult, 1) as ult
        from ln left join bruto b on b.item_id = ln.item_id),
    saida as (
      select t.codigo_produto, t.sub, t.descricao, sum(t.qtd) as qtd, t.unit, sum(round(t.qtd * t.unit, 2)) as bruto,
             sum(case when t.sub = d.ult and d.d < 0 then -d.d else 0 end) as desconto
        from todas t join dif d on d.item_id = t.item_id
       group by t.codigo_produto, t.sub, t.descricao, t.unit
      union all
      select d.codigo_produto, 99, 'Ajuste do cálculo · ' || d.produto, 1::numeric, sum(d.d), sum(d.d), 0
        from dif d where d.d > 0.005 group by d.codigo_produto, d.produto)
    select coalesce(jsonb_agg(jsonb_build_object('codigo_produto', s.codigo_produto, 'descricao', s.descricao, 'quantidade', s.qtd, 'valor_unitario', s.unit, 'desconto', round(s.desconto, 2),
                                                 'valor_total', round(s.bruto - s.desconto, 2)) order by s.codigo_produto, s.sub, s.unit), '[]'::jsonb)
      into v_lin from saida s;
  end if;

  return jsonb_build_object('competencia', v_comp, 'cabecalho', v_cab, 'linhas', v_lin,
    'totais', (select jsonb_build_object('servicos', round(coalesce(sum(e.q * e.u), 0), 2), 'descontos', round(coalesce(sum(e.d), 0), 2), 'total', round(coalesce(sum(e.t), 0), 2),
                                         'percentual_desconto', case when coalesce(sum(e.q * e.u), 0) > 0 then round(coalesce(sum(e.d), 0) / sum(e.q * e.u) * 100, 4) else 0 end)
                 from (select (x ->> 'quantidade')::numeric as q, (x ->> 'valor_unitario')::numeric as u, (x ->> 'desconto')::numeric as d, (x ->> 'valor_total')::numeric as t from jsonb_array_elements(v_lin) x) e));
end $$;

grant execute on function public.fn_contrato_como_omie(text, date) to authenticated;
notify pgrst, 'reload schema';
select public.registrar_versao(179, 'contrato_como_omie');

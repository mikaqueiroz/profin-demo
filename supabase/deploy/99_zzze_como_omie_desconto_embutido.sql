-- ProFin — atualização 0183 (Como fica no Omie: desconto embutido no valor unitário). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0183 — “Como fica no Omie”: o desconto vai EMBUTIDO no valor unitário, não como percentual nem como valor de desconto.
-- No Omie o desconto não é lançado (nem em % nem em R$) para o imposto não incidir sobre o valor bruto: cada linha vale o preço já líquido. Então, na janela:
--   • valor_unitario da linha = valor líquido por unidade (valor cheio − desconto) / quantidade; desconto da linha e do total = 0; % do desconto = 0; valor_total da linha = valor líquido do cálculo;
--   • o desconto que o cálculo aplicou continua informado à parte (desconto_embutido por linha e nos totais, e percentual_embutido) só para a tela explicar que já está dentro dos valores.
-- O total continua igual ao valor calculado do contrato. Só leitura. Pode ser rodado de novo sem erro.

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
    select coalesce(jsonb_agg(jsonb_build_object('codigo_produto', null, 'descricao', 'Anuidade do contrato (Contratos anuais)', 'quantidade', 1, 'valor_unitario', s.v, 'desconto', 0, 'desconto_embutido', 0, 'valor_total', s.v)), '[]'::jsonb)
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
    -- desconto do item repartido em proporção ao valor cheio de cada linha (a última leva o resto dos centavos): cada linha sai com o mesmo percentual, já embutido no valor unitário
    rep as (
      select t.item_id, t.codigo_produto, t.sub, t.descricao, t.qtd, t.unit, round(t.qtd * t.unit, 2) as bruto, d.d, d.ult, coalesce(b.b, 0) as bi,
             case when d.d < 0 and coalesce(b.b, 0) > 0 then round(round(t.qtd * t.unit, 2) * (-d.d) / b.b, 2) else 0 end as desc_prop
        from todas t join dif d on d.item_id = t.item_id left join bruto b on b.item_id = t.item_id),
    rep2 as (
      select r.*, case when r.d < 0 and r.bi > 0 and r.sub = r.ult
                       then (-r.d) - coalesce(sum(r.desc_prop) over (partition by r.item_id order by r.sub rows between unbounded preceding and 1 preceding), 0)
                       else r.desc_prop end as desconto
        from rep r),
    saida as (
      select r.codigo_produto, r.sub, r.descricao, sum(r.qtd) as qtd, r.unit, sum(r.bruto) as bruto, sum(r.desconto) as desconto
        from rep2 r
       group by r.codigo_produto, r.sub, r.descricao, r.unit
      union all
      select d.codigo_produto, 99, 'Ajuste do cálculo · ' || d.produto, 1::numeric, sum(d.d), sum(d.d), 0
        from dif d where d.d > 0.005 group by d.codigo_produto, d.produto)
    select coalesce(jsonb_agg(jsonb_build_object('codigo_produto', s.codigo_produto, 'descricao', s.descricao, 'quantidade', s.qtd, 'valor_unitario', case when s.desconto > 0 and s.qtd > 0 then round((s.bruto - s.desconto) / s.qtd, 2) else s.unit end, 'desconto', 0,
                                                 'desconto_embutido', round(s.desconto, 2), 'valor_total', round(s.bruto - s.desconto, 2)) order by s.codigo_produto, s.sub, s.unit), '[]'::jsonb)
      into v_lin from saida s;
  end if;

  return jsonb_build_object('competencia', v_comp, 'cabecalho', v_cab, 'linhas', v_lin,
    'totais', (select jsonb_build_object('servicos', round(coalesce(sum(e.t), 0), 2), 'descontos', 0, 'total', round(coalesce(sum(e.t), 0), 2), 'percentual_desconto', 0,
                                         'desconto_embutido', round(coalesce(sum(e.emb), 0), 2),
                                         'percentual_embutido', case when coalesce(sum(e.t + e.emb), 0) > 0 then round(coalesce(sum(e.emb), 0) / sum(e.t + e.emb) * 100, 2) else 0 end)
                 from (select (x ->> 'valor_total')::numeric as t, coalesce((x ->> 'desconto_embutido')::numeric, 0) as emb from jsonb_array_elements(v_lin) x) e));
end $$;

grant execute on function public.fn_contrato_como_omie(text, date) to authenticated;
notify pgrst, 'reload schema';
select public.registrar_versao(183, 'como_omie_desconto_embutido');

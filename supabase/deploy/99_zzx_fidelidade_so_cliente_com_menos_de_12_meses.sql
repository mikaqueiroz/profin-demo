-- ProFin — atualização 0176 (fidelidade: só o cliente com menos de 12 meses de contrato é verificado e confirmado). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0176 — Fidelidade: só o cliente com menos de 12 meses de contrato é verificado e confirmado.
-- O apontamento “Fidelidade do cliente não informada (0 = sem fidelidade)” olhava só a vigência inicial do contrato do apontamento; cliente antigo com contrato novo/renovado (vigência inicial recente)
-- continuava sendo cobrado. Agora o tempo é o do CLIENTE: a vigência inicial mais antiga entre os contratos dele. Passou de 12 meses = sem fidelidade (zero), sem apontamento; sem data conhecida também não pede.
--   • fn_contrato_ficha: o apontamento sem_fidelidade só aparece quando o cliente começou há menos de 12 meses;
--   • contratos ativos e suspensos de cliente com mais de 12 meses e sem fidelidade informada passam a constar com fidelidade 0 (já confirmada). Quem já tem fidelidade cadastrada não muda.
-- O resto da ficha não muda. Pode ser rodado de novo sem erro.

create or replace function public.fn_contrato_ficha(p_numero text) returns jsonb
language plpgsql stable as $$
declare
  k public.contratos; cl public.clientes; v_comp date; v_proj text; v_res jsonb; v_serv jsonb; v_und jsonb; v_emp jsonb; v_diag jsonb := '[]'::jsonb; v_calc numeric; v_nsrv int; v_nund int; v_perfil public.renovacao_perfil;
begin
  select * into k from public.contratos where numero = p_numero;
  if not found then return null; end if;
  select * into cl from public.clientes where cnpj = k.cnpj;
  select max(competencia) into v_comp from public.fat_linhas;
  select projeto_omie into v_proj from public.fat_contrato_projeto where contrato = p_numero;
  select * into v_perfil from public.renovacao_perfil where numero_contrato = p_numero;

  -- serviços: do cadastro (itens por unidade e kits do contrato) e o modelo ainda sem unidade
  select coalesce(jsonb_agg(s order by s ->> 'codigo_produto'), '[]'::jsonb) into v_serv from (
    select jsonb_build_object('codigo_produto', g.codigo_produto, 'produto', g.produto, 'modo', g.modo, 'origem', 'cadastro', 'itens', g.itens, 'unidades', g.unidades,
             'valor_calculado', (select round(sum(l.valor_calc) filter (where l.cobra), 2) from public.fat_linhas l where l.competencia = v_comp and l.contrato = p_numero and l.codigo_produto is not distinct from g.codigo_produto),
             'preco', g.preco, 'kits', g.kits) as s
      from (select i.codigo_produto, max(i.produto) as produto, (array_agg(i.modo order by i.id))[1] as modo, count(*)::int as itens, count(distinct i.cod_unidade)::int as unidades,
                   (array_agg(jsonb_build_object('valor_fixo', i.valor_fixo, 'placa_fixo', i.placa_fixo, 'fx1_qtd', i.fx1_qtd, 'fx1_valor', i.fx1_valor, 'fx2_qtd', i.fx2_qtd, 'fx2_valor', i.fx2_valor, 'faixa_modo', i.faixa_modo, 'desconto_pct', i.desconto_pct) order by (i.fx1_valor is null and i.valor_fixo is null and i.placa_fixo is null), i.id))[1] as preco,
                   (select coalesce(jsonb_agg(jsonb_build_object('valor', ki.kit_valor, 'qtd', ki.kit_qtd, 'isento', ki.kit_isento) order by ki.kit_valor), '[]'::jsonb) from public.fat_itens ki where ki.contrato = p_numero and ki.codigo_produto is not distinct from i.codigo_produto and ki.kit_contrato and ki.status = 'ATIVO') as kits
              from public.fat_itens i where i.contrato = p_numero and i.status in ('ATIVO', 'SUSPENSO') and i.pontual_em is null group by i.codigo_produto) g
    union all
    select jsonb_build_object('codigo_produto', t.codigo_produto, 'produto', t.produto, 'modo', t.modo, 'origem', 'modelo', 'itens', 0, 'unidades', 0, 'valor_calculado', null,
             'preco', jsonb_build_object('valor_fixo', t.valor_fixo, 'placa_fixo', t.placa_fixo, 'fx1_qtd', t.fx1_qtd, 'fx1_valor', t.fx1_valor, 'fx2_qtd', t.fx2_qtd, 'fx2_valor', t.fx2_valor, 'faixa_modo', t.faixa_modo, 'desconto_pct', t.desconto_pct, 'faixa1_por_placa', t.faixa1_por_placa, 'faixa_por_unidade', t.faixa_por_unidade, 'valor_fixo_por_unidade', t.valor_fixo_por_unidade, 'inicio_cobranca', t.inicio_cobranca), 'kits', '[]'::jsonb)
      from public.contrato_servicos t where t.contrato = p_numero
       and not exists (select 1 from public.fat_itens i where i.contrato = p_numero and i.codigo_produto = t.codigo_produto and i.status in ('ATIVO', 'SUSPENSO'))
  ) z(s);
  v_nsrv := jsonb_array_length(v_serv);

  -- unidades e empresas do Opslog vinculadas
  select coalesce(jsonb_agg(jsonb_build_object('cod_empresa', u.cod_empresa, 'empresa', u.empresa, 'cod_unidade', u.cod_unidade, 'unidade', u.unidade, 'placas', u.placas, 'servicos', u.servicos) order by u.empresa, u.unidade), '[]'::jsonb), count(*)::int into v_und, v_nund
    from (select x.cod_empresa, x.cod_unidade, coalesce(max(i.empresa), max(us.empresa)) as empresa, coalesce(max(i.unidade), max(us.unidade)) as unidade, max(us.placas) as placas,
                 count(distinct i.codigo_produto) filter (where i.status in ('ATIVO', 'SUSPENSO'))::int as servicos
            from (select l.cod_empresa, l.cod_unidade from public.fat_unidade_contrato l where l.contrato = p_numero
                  union select i2.cod_empresa, i2.cod_unidade from public.fat_itens i2 where i2.contrato = p_numero and i2.cod_unidade is not null and i2.status in ('ATIVO', 'SUSPENSO')) x
            left join public.fat_itens i on i.cod_empresa = x.cod_empresa and i.cod_unidade = x.cod_unidade and i.contrato = p_numero
            left join public.fat_uso us on us.competencia = v_comp and us.cod_empresa = x.cod_empresa and us.cod_unidade = x.cod_unidade
           group by x.cod_empresa, x.cod_unidade) u;
  select coalesce(jsonb_agg(distinct jsonb_build_object('cod_empresa', o.cod_empresa, 'codigo_omie', o.codigo_omie, 'cnpj', o.cnpj, 'observacao', o.observacao)), '[]'::jsonb) into v_emp from public.fat_empresa_omie o where o.codigo_omie = p_numero;
  select round(sum(l.valor_calc) filter (where l.cobra), 2) + case when count(*) filter (where l.cobra) > 0 then (select coalesce(sum(m.valor), 0) from public.fat_modelo_servicos(p_numero, v_comp) m) else 0 end into v_calc from public.fat_linhas l where l.competencia = v_comp and l.contrato = p_numero;

  -- divergências baratas (as pesadas vêm de fn_contrato_apontamentos)
  if k.situacao = 'Ativo' and v_nsrv = 0 then v_diag := v_diag || jsonb_build_array(jsonb_build_object('tipo', 'sem_servico', 'gravidade', 'alerta', 'texto', 'Contrato ativo sem nenhum serviço cadastrado.')); end if;
  if k.situacao = 'Ativo' and v_nsrv > 0 and v_nund = 0 then v_diag := v_diag || jsonb_build_array(jsonb_build_object('tipo', 'sem_unidade', 'gravidade', 'info', 'texto', 'Nenhuma unidade vinculada: vincule pela conciliação do consolidado do Opslog (Cálculo de faturamento → Vincular unidades).')); end if;
  if exists (select 1 from public.contrato_servicos t where t.contrato = p_numero and not exists (select 1 from public.fat_itens i where i.contrato = p_numero and i.codigo_produto = t.codigo_produto and i.status in ('ATIVO', 'SUSPENSO'))) and v_nund > 0 then
    v_diag := v_diag || jsonb_build_array(jsonb_build_object('tipo', 'servico_sem_item', 'gravidade', 'alerta', 'texto', 'Há serviço do contrato ainda sem itens nas unidades vinculadas: use “Aplicar aos itens das unidades”.'));
  end if;
  if k.situacao = 'Ativo' and k.vigencia_final is not null and k.vigencia_final < current_date then v_diag := v_diag || jsonb_build_array(jsonb_build_object('tipo', 'vigencia_vencida', 'gravidade', 'alerta', 'texto', 'Contrato ativo com a vigência vencida em ' || to_char(k.vigencia_final, 'DD/MM/YYYY') || '.')); end if;
  if k.situacao = 'Ativo' and (v_perfil.indice is null or v_perfil.modelo_renovacao is null) then v_diag := v_diag || jsonb_build_array(jsonb_build_object('tipo', 'sem_renovacao', 'gravidade', 'alerta', 'texto', 'Índice ou tipo de renovação não informado: a renovação não consegue calcular o reajuste.')); end if;
  if k.situacao = 'Ativo' and k.fidelidade_meses is null and (select min(x.vigencia_inicial) from public.contratos x where x.cnpj = k.cnpj) > public.hoje() - interval '12 months' then v_diag := v_diag || jsonb_build_array(jsonb_build_object('tipo', 'sem_fidelidade', 'gravidade', 'info', 'texto', 'Fidelidade do cliente não informada (0 = sem fidelidade).')); end if;
  if k.situacao = 'Cancelado' and k.fidelidade_meses > 0 and (coalesce(k.fidelidade_inicio, k.vigencia_inicial) + (k.fidelidade_meses::text || ' months')::interval)::date > current_date then
    v_diag := v_diag || jsonb_build_array(jsonb_build_object('tipo', 'cancelado_na_fidelidade', 'gravidade', 'alerta', 'texto', 'Contrato cancelado dentro da fidelidade (vai até ' || to_char((coalesce(k.fidelidade_inicio, k.vigencia_inicial) + (k.fidelidade_meses::text || ' months')::interval)::date, 'DD/MM/YYYY') || '): conferir multa ou condição de saída.'));
  end if;
  if k.situacao = 'Ativo' and v_proj is null then v_diag := v_diag || jsonb_build_array(jsonb_build_object('tipo', 'sem_projeto', 'gravidade', 'alerta', 'texto', 'Projeto no Omie não informado.')); end if;
  if exists (select 1 from public.fat_empresa_omie o where o.codigo_omie = p_numero and o.cnpj is not null and regexp_replace(o.cnpj, '\D', '', 'g') <> k.cnpj) then
    v_diag := v_diag || jsonb_build_array(jsonb_build_object('tipo', 'cnpj_empresa', 'gravidade', 'alerta', 'texto', 'O CNPJ vinculado à empresa do Opslog é diferente do CNPJ do contrato.'));
  end if;
  if exists (select 1 from public.contratos o where o.cnpj = k.cnpj and o.numero <> p_numero and o.situacao = 'Ativo') and k.situacao = 'Ativo' then
    v_diag := v_diag || jsonb_build_array(jsonb_build_object('tipo', 'outro_contrato', 'gravidade', 'info', 'texto', 'O cliente tem outros contratos ativos (veja a lista abaixo).'));
  end if;

  v_res := jsonb_build_object(
    'contrato', to_jsonb(k) || jsonb_build_object('projeto_omie', v_proj, 'fidelidade_fim', case when k.fidelidade_meses > 0 then (coalesce(k.fidelidade_inicio, k.vigencia_inicial) + (k.fidelidade_meses::text || ' months')::interval)::date end),
    'cliente', to_jsonb(cl),
    'outros_contratos', (select coalesce(jsonb_agg(jsonb_build_object('numero', o.numero, 'situacao', o.situacao, 'valor_mensal', o.valor_mensal, 'vigencia_final', o.vigencia_final) order by o.numero), '[]'::jsonb) from public.contratos o where o.cnpj = k.cnpj and o.numero <> p_numero),
    'renovacao', jsonb_build_object('perfil', to_jsonb(v_perfil),
      'ciclos', (select coalesce(jsonb_agg(to_jsonb(c) order by c.competencia desc), '[]'::jsonb) from (select rc.competencia, rc.vigencia_final_original, rc.valor_antigo, rc.valor_novo_aplicado, rc.valor_novo_manual, rc.indice, rc.taxa_aplicada, rc.nova_vigencia from public.renovacao_ciclos rc where rc.numero_contrato = p_numero order by rc.competencia desc limit 6) c)),
    'concessoes', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'tipo', c.bloco, 'pct', c.pct, 'qtd_parcelas', c.qtd_parcelas, 'mes_inicio', c.mes_inicio, 'situacao', c.situacao, 'modulos', c.modulos) order by c.mes_inicio desc), '[]'::jsonb)
                     from public.concessoes c where c.contrato = p_numero or (c.contrato is null and c.cnpj = k.cnpj)),
    'anual', (select to_jsonb(a) from public.anuais_contratos a where a.contrato = p_numero),
    'servicos', v_serv, 'unidades', v_und, 'empresas_omie', v_emp,
    'faturamento', jsonb_build_object('competencia', v_comp, 'calculado', v_calc,
      'titulos', (select coalesce(jsonb_agg(jsonb_build_object('emissao', t.emissao, 'nota_fiscal', t.nota_fiscal, 'valor', t.valor_conta, 'situacao', t.situacao, 'vencimento', t.vencimento) order by t.emissao desc), '[]'::jsonb)
                    from (select * from public.titulos tt where tt.numero_contrato = p_numero order by tt.emissao desc nulls last limit 8) t)),
    'divergencias', v_diag,
    'historico_status', (select coalesce(jsonb_agg(jsonb_build_object('de', h.de, 'para', h.para, 'origem', h.origem, 'em', h.em, 'por_nome', h.por_nome) order by h.em desc), '[]'::jsonb) from (select * from public.contrato_situacao_historico hh where hh.contrato = p_numero order by hh.em desc limit 8) h));
  return v_res;
end $$;

update public.contratos k set fidelidade_meses = 0
 where k.fidelidade_meses is null and k.situacao in ('Ativo', 'Suspenso')
   and (select min(x.vigencia_inicial) from public.contratos x where x.cnpj = k.cnpj) <= public.hoje() - interval '12 months';

grant execute on function public.fn_contrato_ficha(text) to authenticated;
notify pgrst, 'reload schema';
select public.registrar_versao(176, 'fidelidade_so_cliente_com_menos_de_12_meses');

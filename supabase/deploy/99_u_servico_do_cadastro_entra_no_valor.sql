-- ProFin — atualização 0119 (o serviço do cadastro do contrato, ainda sem unidades, entra no valor do contrato pelo valor do cadastro). Para bancos que JÁ rodaram 0118. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0119 — Serviço do cadastro do contrato, ainda sem unidades, entra no valor do contrato pelo valor do cadastro.
-- Sem unidades não há placas: o serviço por FAIXA vale o valor da PRIMEIRA faixa (piso, quando a primeira faixa não é por placa), o VALOR FIXO vale o valor fixo (com o desconto vigente) e o serviço
-- “sem cobrança” vale zero. Serviço por placa (PLACA-FIXO), por colaborador e faixa cobrada por placa dependem da quantidade e ficam em zero até haver unidades.
-- Só conta em contrato ATIVO que já tem alguma linha cobrando no mês (o contrato cancelado, suspenso sem validação ou anual fora do mês continua sem cobrar). Kits já são itens do contrato e seguem como antes.
--   • fat_modelo_servicos(contrato, competência)  a regra, num lugar só: o valor de cada serviço que está só no cadastro do contrato;
--   • vw_fat_contratos (valor_novo, e com ele o painel, a conferência, a diferença para o Omie e a análise), fn_contratos_lista (valor calculado e o sinal “Valor ≠ Omie”),
--     fn_contrato_ficha (calculado e divergência) e fn_fat_contrato_servicos (coluna Valor da lista de serviços) passam a usar essa regra.
-- Pode ser rodado de novo sem erro.

create or replace function public.fat_modelo_servicos(p_contrato text, p_competencia date) returns table (codigo_produto text, valor numeric)
language sql stable as $$
  select t.codigo_produto,
         round(case t.modo when 'VALOR FIXO' then coalesce(t.valor_fixo, 0)
                           when 'PLACA-FAIXA' then case when t.faixa1_por_placa then 0 else coalesce(t.fx1_valor, 0) end
                           else 0 end
               * case when t.desconto_pct is not null and date_trunc('month', p_competencia)::date >= coalesce(date_trunc('month', t.desconto_inicio)::date, date_trunc('month', p_competencia)::date)
                           and (t.desconto_fim is null or date_trunc('month', p_competencia)::date <= t.desconto_fim) then 1 - t.desconto_pct else 1 end, 2)
    from public.contrato_servicos t join public.contratos k on k.numero = t.contrato
   where t.contrato = p_contrato and k.situacao = 'Ativo'
     and not exists (select 1 from public.fat_itens i where i.contrato = t.contrato and i.codigo_produto = t.codigo_produto)
$$;

create or replace view public.vw_fat_contratos with (security_invoker = true) as
with prova as (
  select h.competencia, h.contrato, max(h.prova_real) as prova_real
    from public.fat_hist h where h.origem = 'planilha' and h.prova_real > 0 group by h.competencia, h.contrato
), agg as (
  select v.competencia, v.contrato,
         max(v.empresa) as empresa,
         min(case when v.projeto_omie ilike 'const%' or v.projeto_omie ilike 'projeto 30%' then 1 when v.projeto_omie ilike 'valida%' then 2 when v.projeto_omie ilike 'vari%' then 3 when v.projeto_omie ilike 'pre%' then 4 else 5 end) as etapa_ord,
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
       coalesce(k.valor_mensal, case when la.competencia is not null then nullif(a.valor_anterior, 0) end, pa.prova_real, nullif(a.valor_anterior, 0)) as valor_referencia,
       case when k.valor_mensal is not null then 'Omie' when la.competencia is not null and nullif(a.valor_anterior, 0) is not null then 'Cálculo do mês anterior no ProFin' when pa.prova_real is not null then 'Prova real do mês anterior' when a.valor_anterior > 0 then 'Soma das linhas do mês anterior' end as fonte_referencia,
       a.qtd_alteradas, a.qtd_faixa, a.qtd_valor, a.qtd_novos, a.qtd_removidos, a.pendentes_manuais, a.referencia_manual,
       round(a.valor_novo - coalesce(k.valor_mensal, case when la.competencia is not null then nullif(a.valor_anterior, 0) end, pa.prova_real, nullif(a.valor_anterior, 0), 0), 2) as diferenca_referencia,
       round(a.valor_novo - coalesce(p.prova_real, 0), 2) as diferenca_prova,
       case a.etapa_ord when 1 then 'Constantes' when 2 then 'Validação' when 3 then 'Variáveis' when 4 then 'Pré-notas' else 'Sem projeto' end as etapa,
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

create or replace function public.fn_contratos_lista() returns table (
  numero text, cnpj text, cliente text, situacao text, vigencia_inicial date, vigencia_final date, valor_mensal numeric, projeto_omie text, indice text, modelo_renovacao text,
  qtd_servicos int, qtd_unidades int, empresas int[], valor_calculado numeric, sinais text[], fidelidade_meses int, fidelidade_fim date)
language sql stable as $$
  with comp as (select max(l.competencia) as c from public.fat_linhas l),
  svc as (
    select x.contrato, count(distinct x.codigo_produto)::int as n from (
      select i.contrato, i.codigo_produto from public.fat_itens i where i.status in ('ATIVO', 'SUSPENSO') and i.contrato is not null and i.pontual_em is null
      union select t.contrato, t.codigo_produto from public.contrato_servicos t) x group by x.contrato),
  und as (
    select x.contrato, count(*)::int as n, array_agg(distinct x.cod_empresa) as emp from (
      select i.contrato, i.cod_empresa, i.cod_unidade from public.fat_itens i where i.status in ('ATIVO', 'SUSPENSO') and i.contrato is not null and i.cod_unidade is not null
      union select l.contrato, l.cod_empresa, l.cod_unidade from public.fat_unidade_contrato l) x group by x.contrato),
  emo as (select o.codigo_omie as contrato, array_agg(distinct o.cod_empresa) as emp from public.fat_empresa_omie o group by o.codigo_omie),
  calc as (select l.contrato, round(sum(l.valor_calc) filter (where l.cobra), 2) + case when count(*) filter (where l.cobra) > 0 then (select coalesce(sum(m.valor), 0) from public.fat_modelo_servicos(l.contrato, (select c from comp)) m) else 0 end as v from public.fat_linhas l where l.competencia = (select c from comp) and l.contrato is not null group by l.contrato)
  select k.numero, k.cnpj, coalesce(cl.nome_fantasia, cl.razao_social), k.situacao, k.vigencia_inicial, k.vigencia_final, k.valor_mensal, pj.projeto_omie, rp.indice, rp.modelo_renovacao,
         coalesce(svc.n, 0), coalesce(und.n, 0),
         (select coalesce(array_agg(distinct e order by e), '{}') from unnest(coalesce(und.emp, '{}') || coalesce(emo.emp, '{}')) e),
         calc.v,
         -- sinal que o analista já justificou ou ignorou na ficha do contrato não conta mais
         (select coalesce(array_agg(s), '{}'::text[]) from unnest(array_remove(array[
           case when k.situacao = 'Ativo' and coalesce(svc.n, 0) = 0 then 'sem_servico' end,
           case when k.situacao = 'Ativo' and coalesce(svc.n, 0) > 0 and coalesce(und.n, 0) = 0 then 'sem_unidade' end,
           case when k.situacao = 'Ativo' and k.vigencia_final is not null and k.vigencia_final < current_date then 'vigencia_vencida' end,
           case when k.situacao = 'Ativo' and (rp.indice is null or rp.modelo_renovacao is null) then 'sem_renovacao' end,
           case when k.situacao = 'Ativo' and calc.v is not null and k.valor_mensal > 0 and abs(k.valor_mensal - calc.v) > 1 then 'valor_diverge' end,
           case when k.situacao = 'Ativo' and pj.projeto_omie is null then 'sem_projeto' end
         ], null)) s where not exists (select 1 from public.contrato_apontamento_revisao r where r.contrato = k.numero and r.tipo = s)),
         k.fidelidade_meses,
         case when k.fidelidade_meses > 0 then (coalesce(k.fidelidade_inicio, k.vigencia_inicial) + (k.fidelidade_meses::text || ' months')::interval)::date end
    from public.contratos k
    join public.clientes cl on cl.cnpj = k.cnpj
    left join svc on svc.contrato = k.numero left join und on und.contrato = k.numero left join emo on emo.contrato = k.numero
    left join calc on calc.contrato = k.numero
    left join public.renovacao_perfil rp on rp.numero_contrato = k.numero
    left join public.fat_contrato_projeto pj on pj.contrato = k.numero
   order by k.numero
$$;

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
             'preco', jsonb_build_object('valor_fixo', t.valor_fixo, 'placa_fixo', t.placa_fixo, 'fx1_qtd', t.fx1_qtd, 'fx1_valor', t.fx1_valor, 'fx2_qtd', t.fx2_qtd, 'fx2_valor', t.fx2_valor, 'faixa_modo', t.faixa_modo, 'desconto_pct', t.desconto_pct), 'kits', '[]'::jsonb)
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
  if k.situacao = 'Ativo' and k.fidelidade_meses is null then v_diag := v_diag || jsonb_build_array(jsonb_build_object('tipo', 'sem_fidelidade', 'gravidade', 'info', 'texto', 'Fidelidade do cliente não informada (0 = sem fidelidade).')); end if;
  if k.situacao = 'Cancelado' and k.fidelidade_meses > 0 and (coalesce(k.fidelidade_inicio, k.vigencia_inicial) + (k.fidelidade_meses::text || ' months')::interval)::date > current_date then
    v_diag := v_diag || jsonb_build_array(jsonb_build_object('tipo', 'cancelado_na_fidelidade', 'gravidade', 'alerta', 'texto', 'Contrato cancelado dentro da fidelidade (vai até ' || to_char((coalesce(k.fidelidade_inicio, k.vigencia_inicial) + (k.fidelidade_meses::text || ' months')::interval)::date, 'DD/MM/YYYY') || '): conferir multa ou condição de saída.'));
  end if;
  if k.situacao = 'Ativo' and v_proj is null then v_diag := v_diag || jsonb_build_array(jsonb_build_object('tipo', 'sem_projeto', 'gravidade', 'alerta', 'texto', 'Projeto no Omie não informado.')); end if;
  if k.situacao = 'Ativo' and v_calc is not null and k.valor_mensal > 0 and abs(k.valor_mensal - v_calc) > 1 then
    v_diag := v_diag || jsonb_build_array(jsonb_build_object('tipo', 'valor_diverge', 'gravidade', 'alerta', 'texto', 'Valor do contrato no Omie R$ ' || public.fat_brl(k.valor_mensal) || ' × calculado no ProFin R$ ' || public.fat_brl(v_calc) || ' (' || to_char(v_comp, 'MM/YYYY') || ').'));
  end if;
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
         null::text, (select m.valor from public.fat_modelo_servicos(p_contrato, p_competencia) m where m.codigo_produto = t.codigo_produto),
         'Serviço do cadastro do contrato, ainda sem unidades: vale o valor do cadastro (primeira faixa, valor fixo ou kit); por placa ou colaborador só com unidades.', 'modelo'::text
    from public.contrato_servicos t
   where t.contrato = p_contrato and not exists (select 1 from its i where i.codigo_produto = t.codigo_produto)
  order by 1
$$;

notify pgrst, 'reload schema';
select public.registrar_versao(119, 'servico_do_cadastro_entra_no_valor_do_contrato');

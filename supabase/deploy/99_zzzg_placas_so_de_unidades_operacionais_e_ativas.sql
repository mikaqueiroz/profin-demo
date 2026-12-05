-- ProFin — atualização 0185 (só contam as placas de unidades operacionais e ativas: o relatório de placas marca a unidade inativa). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0185 — Só contam as placas de unidades OPERACIONAIS e ATIVAS.
-- O consolidado do Opslog traz o total de placas e “usada para” de cada unidade, mas não a situação da unidade; essa vem do relatório de placas (fat_placas.status_unidade). Unidade que o relatório marca como
-- INATIVA (caso da empresa “CobaltLog transportes Histórico”, com 186 placas somando junto da unidade nova) passava a contar no total do contrato e na faixa. Agora:
--   • vw_fat_unidade_inativa: unidades inativas no relatório de placas de cada mês (ligação por nome da empresa e da unidade; sem relatório do mês, nada é marcado como inativo);
--   • cálculo do faturamento: o item da unidade inativa não cobra (“Não cobra: unidade inativa no relatório de placas do Opslog”) e as placas dela saem da soma da faixa; como antes, unidade que o consolidado
--     marca com “usada para” diferente de OPERACIONAL também não cobra nem soma;
--   • totais do contrato, serviços do contrato e unidades do contrato: placas (e multas) só das unidades operacionais e ativas; fn_fat_contrato_unidades ganha a coluna conta (falso = unidade que não conta).
-- Pode ser rodado de novo sem erro.

create or replace view public.vw_fat_unidade_inativa with (security_invoker = true) as
select p.competencia, lower(trim(p.empresa)) as e, lower(trim(p.unidade)) as un
  from public.fat_placas p
 group by p.competencia, lower(trim(p.empresa)), lower(trim(p.unidade))
having bool_or(p.status_unidade is false) and not bool_or(coalesce(p.status_unidade, false));
grant select on public.vw_fat_unidade_inativa to authenticated;

create or replace function public._fat_calcular_base(p_competencia date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_comp date := date_trunc('month', p_competencia)::date;
  v_fim  date := (date_trunc('month', p_competencia) + interval '1 month')::date - 1;
  v_ant  date := (date_trunc('month', p_competencia) - interval '1 month')::date;
  v_n int; v_cong int; v_uso int; v_uso_ant boolean; v_hist_ant boolean; v_lin_ant boolean;
begin
  if auth.uid() is not null and not public.has_role('admin', 'analista') then raise exception 'Sem permissão para calcular o faturamento.' using errcode = '42501'; end if;
  select count(*) into v_uso from public.fat_uso where competencia = v_comp;
  select exists (select 1 from public.fat_uso where competencia = v_ant) into v_uso_ant;
  select exists (select 1 from public.fat_hist where competencia = v_ant and origem = 'planilha') into v_hist_ant;
  select exists (select 1 from public.fat_linhas where competencia = v_ant) into v_lin_ant;   -- mês anterior já calculado no ProFin: é ele a base da comparação
  if v_uso = 0 then raise exception 'Importe o consolidado do mês % antes de calcular.', to_char(v_comp, 'MM/YYYY'); end if;
  -- contrato com o checklist marcado (Conferido ou Lançado) fica travado: as linhas dele não são refeitas, o conferido não muda sozinho
  select count(*) into v_cong from public.fat_andamento where competencia = v_comp and (conferido or faturado);
  delete from public.fat_linhas where competencia = v_comp and not exists (select 1 from public.fat_andamento a where a.competencia = v_comp and a.contrato = fat_linhas.contrato and (a.conferido or a.faturado));
  insert into public.fat_linhas (competencia, item_id, contrato, cod_empresa, cod_unidade, empresa, unidade, status, projeto_omie, modo, codigo_produto, produto, cobra, tipo_valor, tem_uso,
                                 placas, colaboradores, faixa, valor_calc, memoria, ref_item_id, placas_ant, faixa_ant, valor_ant, status_ant, hist_ant, valor_planilha)
  with inat as (
    -- unidades que o relatório de placas do Opslog marca como INATIVAS neste mês (status_unidade falso em todas as placas da unidade)
    select lower(trim(p.empresa)) as e, lower(trim(p.unidade)) as un from public.fat_placas p where p.competencia = v_comp
     group by 1, 2 having bool_or(p.status_unidade is false) and not bool_or(coalesce(p.status_unidade, false))
  ),
  base as (
    select i.*,
           case when i.codigo_produto = 'SRV00003' then coalesce(u.colaboradores, 0)   -- Controle de Jornada: a base é sempre a quantidade de colaboradores do consolidado
                when i.codigo_produto = 'SRV00028' then coalesce(u.multas_placas, u.placas)
                when i.codigo_produto in ('SRV00029', 'SRV00030', 'SRV00031') then coalesce(u.multas_indicacoes, 0)
                else u.placas end as uso_placas, u.colaboradores as uso_colab, (u.cod_unidade is not null) as tem_uso,
           (u.usada_para is not null and upper(u.usada_para) <> 'OPERACIONAL') as uso_nao_oper, (inat.e is not null) as uso_inativa, u.usada_para as uso_tipo, (kc.situacao = 'Cancelado') as ct_cancelado, (kc.situacao = 'Suspenso') as ct_suspenso, (anc.contrato is not null and anc.meses_faturamento is not null and not (extract(month from v_comp)::int = any (anc.meses_faturamento))) as anual_fora,
           case when i.codigo_produto = 'SRV00003' then coalesce(ua.colaboradores, 0)
                when i.codigo_produto = 'SRV00028' then coalesce(ua.multas_placas, ua.placas)
                when i.codigo_produto in ('SRV00029', 'SRV00030', 'SRV00031') then coalesce(ua.multas_indicacoes, 0)
                else ua.placas end as ua_placas, h.status as h_status, h.valor_total as h_valor, (h.chave is not null) as tem_hist, v_uso_ant as uso_ant_existe,
           hp.status as hp_status, hp.valor_total as hp_valor,
           (pl.item_id is not null) as tem_linha_ant, pl.status as pl_status, pl.cobra as pl_cobra, pl.tipo_valor as pl_tipo, pl.valor_calc as pl_valor, pl.faixa as pl_faixa, pl.placas as pl_placas, pa.valor as pa_valor,
           kc.cobranca_inicio as ct_inicio, vc.resultado as val_res, vc.etapa as val_etapa,
           -- implantação (item pontual) cobra só no mês da data de faturamento; a mensalidade só depois do início da cobrança recorrente do contrato
           (i.status = 'ATIVO' and not i.kit_isento and coalesce(kc.situacao, '') <> 'Cancelado' and (kc.situacao is distinct from 'Suspenso' or coalesce(vc.resultado, '') in ('fatura', 'pendente')) and not (anc.contrato is not null and anc.meses_faturamento is not null and not (extract(month from v_comp)::int = any (anc.meses_faturamento))) and coalesce(vc.resultado, '') <> 'nao_fatura' and not (u.usada_para is not null and upper(u.usada_para) <> 'OPERACIONAL') and inat.e is null and (i.inicio_cobranca is null or i.inicio_cobranca <= v_fim)
            and (case when i.pontual_em is not null then date_trunc('month', i.pontual_em)::date = v_comp else (kc.cobranca_inicio is null or kc.cobranca_inicio <= v_fim) end)) as cobra,
           i.modo as modo_calc,   -- vale SÓ o modo selecionado: os valores preenchidos nos outros campos são ignorados
           -- REGRA: a faixa do PLACA-FAIXA vale para a SOMA das placas das unidades do contrato no serviço (cobra uma vez); a exceção é faixa_por_unidade
           (i.contrato is not null and (i.soma_grupo
                 -- PLACA-FIXO: basta UM item do contrato e serviço marcado para somar; todos os itens ativos entram no grupo (as placas somadas × o valor por placa do item de referência)
                 or (i.modo = 'PLACA-FIXO' and i.status = 'ATIVO' and bool_or(i.soma_grupo and i.status = 'ATIVO') over (partition by i.contrato, i.codigo_produto, i.modo))
                 or (i.modo = 'PLACA-FAIXA' and not i.faixa_por_unidade))) as soma_ef
      from public.fat_itens i
      left join public.fat_uso u  on u.competencia = v_comp and u.cod_empresa = i.cod_empresa and u.cod_unidade = i.cod_unidade
      left join inat on inat.e = lower(trim(u.empresa)) and inat.un = lower(trim(u.unidade))
      left join public.fat_uso ua on ua.competencia = v_ant and ua.cod_empresa = i.cod_empresa and ua.cod_unidade = i.cod_unidade
      left join public.fat_hist h  on h.competencia = v_ant  and h.origem = 'planilha' and h.chave = i.chave
      left join public.fat_hist hp on hp.competencia = v_comp and hp.origem = 'planilha' and hp.chave = i.chave
      left join public.fat_linhas pl on pl.competencia = v_ant and pl.item_id = i.id
      left join public.fat_ajustes pa on pa.competencia = v_ant and pa.item_id = i.id
      left join public.contratos kc on kc.numero = i.contrato
      left join public.anuais_contratos anc on anc.contrato = i.contrato
      left join public.fat_validacao_efetiva(v_comp) vc on vc.contrato = i.contrato
     where not exists (select 1 from public.fat_andamento a where a.competencia = v_comp and a.contrato = i.contrato and (a.conferido or a.faturado))
  ),
  gi as (
    select distinct on (contrato, codigo_produto, cod_unidade) contrato, codigo_produto, cod_unidade, uso_placas, ua_placas
      from base where soma_ef and cobra and contrato is not null order by contrato, codigo_produto, cod_unidade, id
  ),
  gs as (
    select contrato, codigo_produto, sum(coalesce(uso_placas, 0)) as pg, sum(coalesce(ua_placas, 0)) as pga from gi group by contrato, codigo_produto
  ),
  gr as (
    select distinct on (contrato, codigo_produto) contrato, codigo_produto, id as ref_id
      from base where soma_ef and cobra and contrato is not null
     order by contrato, codigo_produto, (fx1_valor is null and valor_fixo is null and placa_fixo is null), id
  ),
  calc as (
    select b.*, gr.ref_id,
           case when gr.ref_id is not null then gs.pg else b.uso_placas end as placas_calc,
           case when not b.uso_ant_existe then null when gr.ref_id is not null then gs.pga else coalesce(b.ua_placas, 0) end as placas_ant_calc,
           (gr.ref_id is not null and gr.ref_id <> b.id) as seguidor
      from base b
      left join gr on b.soma_ef and b.cobra and gr.contrato = b.contrato and gr.codigo_produto is not distinct from b.codigo_produto
      left join gs on gs.contrato = gr.contrato and gs.codigo_produto is not distinct from gr.codigo_produto
  )
  select v_comp, c.id, c.contrato, c.cod_empresa, c.cod_unidade, c.empresa, c.unidade, c.status, c.projeto_omie, c.modo, c.codigo_produto, c.produto, c.cobra,
         case when not c.cobra then 'sem_cobranca'
              when lower(coalesce(c.projeto_omie, '')) like 'valida%' then 'manual'
              else 'calculado' end,
         c.tem_uso, c.placas_calc, c.uso_colab,
         case when c.cobra and not c.seguidor then v.faixa end,
         case when not c.cobra or c.seguidor then 0
              when c.desconto_pct is not null and v_comp >= coalesce(date_trunc('month', c.desconto_inicio)::date, v_comp) and (c.desconto_fim is null or v_comp <= c.desconto_fim)
                then round(coalesce(v.valor, 0) * (1 - c.desconto_pct), 2)
              else coalesce(v.valor, 0) end,
         case when not c.cobra then (case when c.val_res = 'nao_fatura' then 'Não irá faturar neste mês' || case when c.val_etapa is not null then ': cancelamento na etapa “' || c.val_etapa || '”' else ': validado pelo financeiro' end
                                    when c.ct_suspenso and c.status = 'ATIVO' then 'Contrato suspenso no Omie: aguardando a validação do faturamento (vai faturar ou não irá faturar)'
                                    when c.ct_cancelado and c.status = 'ATIVO' then 'Contrato cancelado no Omie: não fatura'
                                    when c.anual_fora and c.status = 'ATIVO' then 'Contrato anual: não fatura neste mês (o faturamento é feito em Contratos anuais, nos meses de faturamento)'
                                    when c.kit_isento and c.status = 'ATIVO' then trim_scale(coalesce(c.kit_qtd, 0))::text || ' kit(s) isento(s): não cobrados'
                                    when c.status = 'ATIVO' and c.uso_inativa then 'Não cobra: unidade inativa no relatório de placas do Opslog'
                                    when c.status = 'ATIVO' and c.uso_nao_oper then 'Não cobra: unidade marcada como ' || c.uso_tipo || ' no Opslog'
                                    when c.status = 'ATIVO' and c.pontual_em is not null then 'Implantação: cobrança única em ' || to_char(c.pontual_em, 'MM/YYYY')
                                    when c.status = 'ATIVO' and greatest(c.ct_inicio, c.inicio_cobranca) > v_fim then 'Mensalidade começa em ' || to_char(greatest(c.ct_inicio, c.inicio_cobranca), 'DD/MM/YYYY')
                                    else 'Não cobra: status ' || coalesce(c.status, 'vazio') end)
              when c.seguidor then 'Somado ao item #' || c.ref_id || ' (soma de placas do contrato e serviço)'
              else v.memoria || case when c.codigo_produto = 'SRV00003' then ' (colaboradores do controle de jornada no consolidado)' when c.codigo_produto = 'SRV00028' then ' (placas monitoradas)' when c.codigo_produto in ('SRV00029', 'SRV00030', 'SRV00031') then ' (indicações de condutor)' else '' end || case when c.modo_calc <> c.modo then ' (modo ' || c.modo || ' sem faixas: aplicado o valor por placa; corrigir o cadastro)' else '' end
                            || case when c.ref_id is not null then ' (soma de ' || c.placas_calc::int || ' placas do contrato e serviço)' else '' end
                            || case when c.desconto_pct is not null then ' · desconto ' || round(c.desconto_pct * 100, 1) || '%' else '' end end,
         c.ref_id,
         case when v_lin_ant then c.pl_placas else c.placas_ant_calc end,
         case when v_lin_ant then c.pl_faixa else case when c.cobra and not c.seguidor and c.h_status = 'ATIVO' and c.uso_ant_existe then va.faixa end end,
         case when v_lin_ant then case when not c.tem_linha_ant then null when not c.pl_cobra then 0 when c.pl_tipo = 'manual' then c.pa_valor when c.pl_tipo = 'sem_cobranca' then 0 else c.pl_valor end
              else case when not c.tem_hist then null when c.h_status <> 'ATIVO' or c.seguidor then 0 when not c.uso_ant_existe then null else coalesce(va.valor, 0) end end,
         case when v_lin_ant then c.pl_status else c.h_status end, (v_hist_ant or v_lin_ant),
         case when c.hp_status = 'ATIVO' then coalesce(c.hp_valor, 0) end
    from calc c
    cross join lateral public.fat_preco(c.modo_calc, c.valor_fixo, c.placa_fixo, c.fx1_qtd, c.fx1_valor, c.fx2_qtd, c.fx2_valor, c.fx3_qtd, c.fx3_valor, c.fx4_qtd, c.fx4_valor, c.fx5_qtd, c.fx5_valor,
                                          c.kit_valor, c.kit_qtd, c.placas_calc, c.faixa_modo, c.faixa1_por_placa) v
    cross join lateral public.fat_preco(c.modo_calc, c.valor_fixo, c.placa_fixo, c.fx1_qtd, c.fx1_valor, c.fx2_qtd, c.fx2_valor, c.fx3_qtd, c.fx3_valor, c.fx4_qtd, c.fx4_valor, c.fx5_qtd, c.fx5_valor,
                                          c.kit_valor, c.kit_qtd, c.placas_ant_calc, c.faixa_modo, c.faixa1_por_placa) va;
  get diagnostics v_n = row_count;
  return jsonb_build_object('competencia', v_comp, 'linhas', v_n, 'uso_anterior', v_uso_ant, 'contratos_travados', v_cong);
end $$;

create or replace function public.fn_fat_contrato_totais(p_competencia date) returns table (
  contrato text, unidades int, placas int, servicos int, itens_ativos int, itens_total int, itens_suspensos int, unidades_suspensas int, multas_placas int, multas_indicacoes int)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  u as (
    select i.contrato, i.cod_empresa, i.cod_unidade from public.fat_itens i where i.status = 'ATIVO' and i.contrato is not null and i.cod_unidade is not null
    union select l.contrato, l.cod_empresa, l.cod_unidade from public.fat_unidade_contrato l),
  up as (
    select u.contrato, count(*)::int as unidades, coalesce(sum(case when vi.e is null and (us.usada_para is null or upper(us.usada_para) = 'OPERACIONAL') then us.placas end), 0)::int as placas
      from u left join public.fat_uso us on us.competencia = (select comp from c) and us.cod_empresa = u.cod_empresa and us.cod_unidade = u.cod_unidade
           left join public.vw_fat_unidade_inativa vi on vi.competencia = (select comp from c) and vi.e = lower(trim(us.empresa)) and vi.un = lower(trim(us.unidade))
     group by u.contrato),
  us_ as (select i.contrato, count(distinct (i.cod_empresa, i.cod_unidade))::int as unidades_suspensas from public.fat_itens i where i.status = 'SUSPENSO' and i.contrato is not null and i.cod_unidade is not null group by i.contrato),
  it as (
    select i.contrato, count(*) filter (where i.status = 'SUSPENSO')::int as itens_suspensos, count(*) filter (where i.status = 'ATIVO')::int as itens_ativos, count(*)::int as itens_total,
           count(distinct i.codigo_produto) filter (where i.status in ('ATIVO', 'SUSPENSO') and i.pontual_em is null)::int as servicos
      from public.fat_itens i where i.contrato is not null group by i.contrato),
  -- multas: só nos contratos com o serviço ativo; cada unidade conta uma vez (placas monitoradas = SRV00028; indicações de condutor = SRV00029, SRV00030 e SRV00031 usam a mesma quantidade)
  mu as (
    select x.contrato,
           case when bool_or(x.pl) then sum(case when x.pl then x.mp else 0 end)::int end as multas_placas,
           case when bool_or(x.ind) then sum(case when x.ind then x.mi else 0 end)::int end as multas_indicacoes
      from (select i.contrato, i.cod_empresa, i.cod_unidade, bool_or(i.codigo_produto = 'SRV00028') as pl, bool_or(i.codigo_produto in ('SRV00029', 'SRV00030', 'SRV00031')) as ind,
                   max(coalesce(us.multas_placas, us.placas, 0)) as mp, max(coalesce(us.multas_indicacoes, 0)) as mi
              from public.fat_itens i
              left join public.fat_uso us on us.competencia = (select comp from c) and us.cod_empresa = i.cod_empresa and us.cod_unidade = i.cod_unidade
              left join public.vw_fat_unidade_inativa vi on vi.competencia = (select comp from c) and vi.e = lower(trim(us.empresa)) and vi.un = lower(trim(us.unidade))
             where vi.e is null and (us.usada_para is null or upper(us.usada_para) = 'OPERACIONAL') and i.status = 'ATIVO' and i.contrato is not null and i.cod_unidade is not null and i.codigo_produto in ('SRV00028', 'SRV00029', 'SRV00030', 'SRV00031')
             group by i.contrato, i.cod_empresa, i.cod_unidade) x
     group by x.contrato),
  ct as (select i.contrato from public.fat_itens i where i.contrato is not null union select l.contrato from public.fat_unidade_contrato l)
  select ct.contrato, coalesce(up.unidades, 0), coalesce(up.placas, 0), coalesce(it.servicos, 0), coalesce(it.itens_ativos, 0), coalesce(it.itens_total, 0), coalesce(it.itens_suspensos, 0), coalesce(us_.unidades_suspensas, 0), mu.multas_placas, mu.multas_indicacoes
    from ct left join it on it.contrato = ct.contrato left join up on up.contrato = ct.contrato left join us_ on us_.contrato = ct.contrato left join mu on mu.contrato = ct.contrato
   order by ct.contrato
$$;

create or replace function public.fn_fat_contrato_servicos(p_competencia date, p_contrato text) returns table (
  codigo_produto text, produto text, modo text, itens_ativos int, itens_suspensos int, itens_total int, unidades int, placas int, soma_grupo boolean,
  preco jsonb, faixa text, valor numeric, memoria text, origem text)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  its as (select i.* from public.fat_itens i where i.contrato = p_contrato),
  uni as (
    select a.codigo_produto,
           count(*)::int as unidades,
           coalesce(sum(case when vi.e is not null or (us.usada_para is not null and upper(us.usada_para) <> 'OPERACIONAL') then 0
                             when a.codigo_produto = 'SRV00028' then coalesce(us.multas_placas, us.placas)
                             when a.codigo_produto in ('SRV00029', 'SRV00030', 'SRV00031') then coalesce(us.multas_indicacoes, 0)
                             else us.placas end), 0)::int as placas
      from (select distinct codigo_produto, cod_empresa, cod_unidade from its where status = 'ATIVO' and cod_unidade is not null) a
      left join public.fat_uso us on us.competencia = (select comp from c) and us.cod_empresa = a.cod_empresa and us.cod_unidade = a.cod_unidade
      left join public.vw_fat_unidade_inativa vi on vi.competencia = (select comp from c) and vi.e = lower(trim(us.empresa)) and vi.un = lower(trim(us.unidade))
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
                            'desconto_inicio', t.desconto_inicio, 'desconto_fim', t.desconto_fim, 'inicio_cobranca', t.inicio_cobranca),
         null::text, (select m.valor from public.fat_modelo_servicos(p_contrato, p_competencia) m where m.codigo_produto = t.codigo_produto),
         case when coalesce(t.inicio_cobranca, (select k.cobranca_inicio from public.contratos k where k.numero = p_contrato)) is not null and date_trunc('month', coalesce(t.inicio_cobranca, (select k.cobranca_inicio from public.contratos k where k.numero = p_contrato)))::date > (select comp from c) then 'Serviço do cadastro do contrato: a cobrança começa em ' || to_char(coalesce(t.inicio_cobranca, (select k.cobranca_inicio from public.contratos k where k.numero = p_contrato)), 'MM/YYYY') || ' e ainda não entra no valor.' else 'Serviço do cadastro do contrato, ainda sem unidades: vale o valor do cadastro (primeira faixa, valor fixo ou kit); por placa ou colaborador só com unidades.' end, 'modelo'::text
    from public.contrato_servicos t
   where t.contrato = p_contrato and not exists (select 1 from its i where i.codigo_produto = t.codigo_produto)
  order by 1
$$;

drop function if exists public.fn_fat_contrato_unidades(date, text);
create or replace function public.fn_fat_contrato_unidades(p_competencia date, p_contrato text) returns table (
  cod_empresa int, cod_unidade int, empresa text, unidade text, placas int, itens_ativos int, itens int, valor numeric, nova boolean, conta boolean)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  und as (
    select i.cod_empresa, i.cod_unidade from public.fat_itens i where i.contrato = p_contrato and i.cod_unidade is not null
    union select l.cod_empresa, l.cod_unidade from public.fat_unidade_contrato l where l.contrato = p_contrato)
  select u.cod_empresa, u.cod_unidade,
         coalesce((select max(i.empresa) from public.fat_itens i where i.cod_empresa = u.cod_empresa), us.empresa),
         coalesce((select max(i.unidade) from public.fat_itens i where i.cod_empresa = u.cod_empresa and i.cod_unidade = u.cod_unidade), us.unidade),
         case when vi.e is null and (us.usada_para is null or upper(us.usada_para) = 'OPERACIONAL') then coalesce(us.placas, 0) else 0 end::int,
         (select count(*) from public.fat_itens i where i.contrato = p_contrato and i.cod_empresa = u.cod_empresa and i.cod_unidade = u.cod_unidade and i.status = 'ATIVO')::int,
         (select count(*) from public.fat_itens i where i.contrato = p_contrato and i.cod_empresa = u.cod_empresa and i.cod_unidade = u.cod_unidade)::int,
         coalesce((select sum(l.valor_final) filter (where l.cobra) from public.vw_fat_linhas l where l.competencia = (select comp from c) and l.contrato = p_contrato and l.cod_empresa = u.cod_empresa and l.cod_unidade = u.cod_unidade), 0),
         not exists (select 1 from public.fat_itens i where i.cod_empresa = u.cod_empresa and i.cod_unidade = u.cod_unidade),
         (vi.e is null and (us.usada_para is null or upper(us.usada_para) = 'OPERACIONAL'))
    from und u
    left join public.fat_uso us on us.competencia = (select comp from c) and us.cod_empresa = u.cod_empresa and us.cod_unidade = u.cod_unidade
    left join public.vw_fat_unidade_inativa vi on vi.competencia = (select comp from c) and vi.e = lower(trim(us.empresa)) and vi.un = lower(trim(us.unidade))
   order by coalesce(us.placas, 0) desc, 3, 4, u.cod_empresa, u.cod_unidade
$$;

revoke all on function public._fat_calcular_base(date) from public, anon, authenticated;
grant execute on function public.fn_fat_contrato_totais(date), public.fn_fat_contrato_servicos(date, text), public.fn_fat_contrato_unidades(date, text) to authenticated;
notify pgrst, 'reload schema';
select public.registrar_versao(185, 'placas_so_de_unidades_operacionais_e_ativas');

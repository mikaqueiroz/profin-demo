-- ProFin — atualização 0074 (faturamento: os kits são do contrato — vários valores, quantidade total e kits isentos). Para bancos que JÁ rodaram 0073. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0074 — Faturamento: os KITS (serviços POR KIT) são do CONTRATO, não da unidade.
-- Cada contrato e serviço de kit tem uma ou mais LINHAS de kit: valor do kit, quantidade e a marca “isento” (kits isentos não são cobrados).
-- Vários valores de kit no mesmo contrato = várias linhas (ex.: 10 × R$ 447,48 e 1 × R$ 447,98). A linha é um item do cadastro sem unidade (fat_itens.kit_contrato = true),
-- então o cálculo, a conferência, o contratado e os vínculos continuam funcionando; ela não conta como unidade nem exige placas.
--   fat_kits_contrato_definir(contrato, serviço, nome, linhas)  grava as linhas de um serviço de kit do contrato (cria, ajusta, remove) e desativa os kits por unidade antigos dele.
--   fat_kits_converter(contrato)                                converte os kits por unidade já cadastrados (agrupa por valor e soma as quantidades); pula contrato com checklist marcado.
-- Pode ser rodado de novo sem erro.

alter table public.fat_itens add column if not exists kit_contrato boolean not null default false;
alter table public.fat_itens add column if not exists kit_isento boolean not null default false;
create index if not exists fat_itens_kit_contrato_idx on public.fat_itens (contrato, codigo_produto) where kit_contrato;

create or replace function public.fat_calcular(p_competencia date) returns jsonb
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
  with base as (
    select i.*,
           case when i.codigo_produto = 'SRV00028' then coalesce(u.multas_placas, u.placas)
                when i.codigo_produto in ('SRV00029', 'SRV00030', 'SRV00031') then coalesce(u.multas_indicacoes, 0)
                else u.placas end as uso_placas, u.colaboradores as uso_colab, (u.cod_unidade is not null) as tem_uso,
           case when i.codigo_produto = 'SRV00028' then coalesce(ua.multas_placas, ua.placas)
                when i.codigo_produto in ('SRV00029', 'SRV00030', 'SRV00031') then coalesce(ua.multas_indicacoes, 0)
                else ua.placas end as ua_placas, h.status as h_status, h.valor_total as h_valor, (h.chave is not null) as tem_hist, v_uso_ant as uso_ant_existe,
           hp.status as hp_status, hp.valor_total as hp_valor,
           (pl.item_id is not null) as tem_linha_ant, pl.status as pl_status, pl.cobra as pl_cobra, pl.tipo_valor as pl_tipo, pl.valor_calc as pl_valor, pl.faixa as pl_faixa, pl.placas as pl_placas, pa.valor as pa_valor,
           (i.status = 'ATIVO' and not i.kit_isento and (i.inicio_cobranca is null or i.inicio_cobranca <= v_fim)) as cobra,
           case when i.modo = 'PLACA-FAIXA' and i.fx1_valor is null and coalesce(i.placa_fixo, 0) > 0 then 'PLACA-FIXO' else i.modo end as modo_calc,
           -- REGRA: a faixa do PLACA-FAIXA vale para a SOMA das placas das unidades do contrato no serviço (cobra uma vez); a exceção é faixa_por_unidade
           (i.contrato is not null and (i.soma_grupo or (i.modo = 'PLACA-FAIXA' and not (i.fx1_valor is null and coalesce(i.placa_fixo, 0) > 0) and not i.faixa_por_unidade))) as soma_ef
      from public.fat_itens i
      left join public.fat_uso u  on u.competencia = v_comp and u.cod_empresa = i.cod_empresa and u.cod_unidade = i.cod_unidade
      left join public.fat_uso ua on ua.competencia = v_ant and ua.cod_empresa = i.cod_empresa and ua.cod_unidade = i.cod_unidade
      left join public.fat_hist h  on h.competencia = v_ant  and h.origem = 'planilha' and h.chave = i.chave
      left join public.fat_hist hp on hp.competencia = v_comp and hp.origem = 'planilha' and hp.chave = i.chave
      left join public.fat_linhas pl on pl.competencia = v_ant and pl.item_id = i.id
      left join public.fat_ajustes pa on pa.competencia = v_ant and pa.item_id = i.id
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
              when lower(coalesce(c.projeto_omie, '')) like 'valida%' or lower(coalesce(c.projeto_omie, '')) like 'projeto 30%' or c.modo = 'COLABORADOR' then 'manual'
              else 'calculado' end,
         c.tem_uso, c.placas_calc, c.uso_colab,
         case when c.cobra and not c.seguidor then v.faixa end,
         case when not c.cobra or c.seguidor then 0
              when c.desconto_pct is not null and v_comp >= coalesce(date_trunc('month', c.desconto_inicio)::date, v_comp) and (c.desconto_fim is null or v_comp <= c.desconto_fim)
                then round(coalesce(v.valor, 0) * (1 - c.desconto_pct), 2)
              else coalesce(v.valor, 0) end,
         case when not c.cobra then (case when c.kit_isento and c.status = 'ATIVO' then trim_scale(coalesce(c.kit_qtd, 0))::text || ' kit(s) isento(s): não cobrados' else 'Não cobra: status ' || coalesce(c.status, 'vazio') end)
              when c.seguidor then 'Somado ao item #' || c.ref_id || ' (soma de placas do contrato e serviço)'
              else v.memoria || case when c.codigo_produto = 'SRV00028' then ' (placas monitoradas)' when c.codigo_produto in ('SRV00029', 'SRV00030', 'SRV00031') then ' (indicações de condutor)' else '' end || case when c.modo_calc <> c.modo then ' (modo ' || c.modo || ' sem faixas: aplicado o valor por placa; corrigir o cadastro)' else '' end
                            || case when c.ref_id is not null then ' (soma de ' || c.placas_calc::int || ' placas do contrato e serviço)' else '' end
                            || case when c.desconto_pct is not null then ' · desconto ' || round(c.desconto_pct * 100, 1) || '%' else '' end end,
         c.ref_id,
         case when v_lin_ant then c.pl_placas else c.placas_ant_calc end,
         case when v_lin_ant then c.pl_faixa else case when c.cobra and not c.seguidor and c.h_status = 'ATIVO' and c.uso_ant_existe then va.faixa end end,
         case when v_lin_ant then case when not c.tem_linha_ant then null when not c.pl_cobra then 0 when c.pl_tipo = 'manual' then c.pa_valor when c.pl_tipo = 'sem_cobranca' then 0 else coalesce(c.pa_valor, c.pl_valor) end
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
  contrato text, unidades int, placas int, servicos int, itens_ativos int, itens_total int, itens_suspensos int, unidades_suspensas int)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  u as (
    select i.contrato, i.cod_empresa, i.cod_unidade from public.fat_itens i where i.status = 'ATIVO' and i.contrato is not null and i.cod_unidade is not null
    union select l.contrato, l.cod_empresa, l.cod_unidade from public.fat_unidade_contrato l),
  up as (
    select u.contrato, count(*)::int as unidades, coalesce(sum(us.placas), 0)::int as placas
      from u left join public.fat_uso us on us.competencia = (select comp from c) and us.cod_empresa = u.cod_empresa and us.cod_unidade = u.cod_unidade
     group by u.contrato),
  us_ as (select i.contrato, count(distinct (i.cod_empresa, i.cod_unidade))::int as unidades_suspensas from public.fat_itens i where i.status = 'SUSPENSO' and i.contrato is not null and i.cod_unidade is not null group by i.contrato),
  it as (
    select i.contrato, count(*) filter (where i.status = 'SUSPENSO')::int as itens_suspensos, count(*) filter (where i.status = 'ATIVO')::int as itens_ativos, count(*)::int as itens_total,
           count(distinct i.codigo_produto) filter (where i.status in ('ATIVO', 'SUSPENSO'))::int as servicos
      from public.fat_itens i where i.contrato is not null group by i.contrato),
  ct as (select i.contrato from public.fat_itens i where i.contrato is not null union select l.contrato from public.fat_unidade_contrato l)
  select ct.contrato, coalesce(up.unidades, 0), coalesce(up.placas, 0), coalesce(it.servicos, 0), coalesce(it.itens_ativos, 0), coalesce(it.itens_total, 0), coalesce(it.itens_suspensos, 0), coalesce(us_.unidades_suspensas, 0)
    from ct left join it on it.contrato = ct.contrato left join up on up.contrato = ct.contrato left join us_ on us_.contrato = ct.contrato
   order by ct.contrato
$$;

create or replace function public.fn_fat_contrato_servicos(p_competencia date, p_contrato text) returns table (
  codigo_produto text, produto text, modo text, itens_ativos int, itens_suspensos int, itens_total int, unidades int, placas int, soma_grupo boolean,
  preco jsonb, faixa text, valor numeric, memoria text)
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
  select g.codigo_produto, max(g.produto), (array_agg(g.modo order by (g.status <> 'ATIVO'), g.id) filter (where g.status in ('ATIVO', 'SUSPENSO')))[1],
         (count(*) filter (where g.status = 'ATIVO'))::int, (count(*) filter (where g.status = 'SUSPENSO'))::int, count(*)::int, coalesce(max(uni.unidades), 0), coalesce(max(uni.placas), 0),
         coalesce(bool_or(g.soma_grupo) filter (where g.status = 'ATIVO'), false),
         max(jsonb_build_object('valor_fixo', ref.valor_fixo, 'placa_fixo', ref.placa_fixo, 'kit_valor', ref.kit_valor, 'kit_qtd', ref.kit_qtd,
                                'fx1_qtd', ref.fx1_qtd, 'fx1_valor', ref.fx1_valor, 'fx2_qtd', ref.fx2_qtd, 'fx2_valor', ref.fx2_valor, 'fx3_qtd', ref.fx3_qtd, 'fx3_valor', ref.fx3_valor,
                                'fx4_qtd', ref.fx4_qtd, 'fx4_valor', ref.fx4_valor, 'fx5_qtd', ref.fx5_qtd, 'fx5_valor', ref.fx5_valor, 'faixa_modo', ref.faixa_modo, 'faixa1_por_placa', ref.faixa1_por_placa, 'desconto_pct', ref.desconto_pct,
                                'desconto_inicio', ref.desconto_inicio, 'desconto_fim', ref.desconto_fim)::text)::jsonb,
         max(lr.faixa), max(val.valor), max(lr.memoria)
    from its g
    left join uni on uni.codigo_produto is not distinct from g.codigo_produto
    left join ref on ref.codigo_produto is not distinct from g.codigo_produto
    left join val on val.codigo_produto is not distinct from g.codigo_produto
    left join lr  on lr.codigo_produto is not distinct from g.codigo_produto
   group by g.codigo_produto
   order by g.codigo_produto
$$;

create or replace function public.importar_fat_itens(p_linhas jsonb, p_arquivo text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_n int; v_novos int; v_pulados int; v_ign int;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para importar o cadastro do faturamento.' using errcode = '42501'; end if;
  if p_linhas is null or jsonb_typeof(p_linhas) <> 'array' or jsonb_array_length(p_linhas) = 0 then raise exception 'O lote do cadastro está vazio.'; end if;
  select count(*) into v_n from jsonb_array_elements(p_linhas);
  select count(*) into v_novos from jsonb_to_recordset(p_linhas) as x(chave text, status text) where not exists (select 1 from public.fat_itens i where i.chave = x.chave) and upper(coalesce(x.status, '')) not in ('INATIVO', 'CANCELADO', 'IMPLANTAÇÃO', 'IMPLANTACAO', 'APOIO', 'EM TESTES');
  select count(*) into v_ign from jsonb_to_recordset(p_linhas) as x(chave text, status text) where not exists (select 1 from public.fat_itens i where i.chave = x.chave) and upper(coalesce(x.status, '')) in ('INATIVO', 'CANCELADO', 'IMPLANTAÇÃO', 'IMPLANTACAO', 'APOIO', 'EM TESTES');
  select count(*) into v_pulados from jsonb_to_recordset(p_linhas) as x(chave text) join public.fat_itens i on i.chave = x.chave and i.editado_em is not null;
  insert into public.fat_itens as i (chave, projeto_omie, contrato, cod_empresa, empresa, cod_unidade, unidade, status, pre_nota, boleto, em_cobranca, inicio_cobranca, data_contrato, pipedrive,
         modo, codigo_produto, produto, valor_fixo, placa_fixo, fx1_qtd, fx1_valor, fx2_qtd, fx2_valor, fx3_qtd, fx3_valor, fx4_qtd, fx4_valor, fx5_qtd, fx5_valor,
         kit_valor, kit_qtd, soma_grupo, observacao, cancelamento_data, cancelamento_motivo, cancelamento_obs)
  select x.chave, x.projeto_omie, x.contrato, x.cod_empresa, x.empresa, x.cod_unidade, x.unidade, x.status, x.pre_nota, x.boleto, x.em_cobranca, x.inicio_cobranca, x.data_contrato, x.pipedrive,
         x.modo, x.codigo_produto, x.produto, x.valor_fixo, x.placa_fixo, x.fx1_qtd, x.fx1_valor, x.fx2_qtd, x.fx2_valor, x.fx3_qtd, x.fx3_valor, x.fx4_qtd, x.fx4_valor, x.fx5_qtd, x.fx5_valor,
         x.kit_valor, x.kit_qtd, coalesce(x.soma_grupo, false), x.observacao, x.cancelamento_data, x.cancelamento_motivo, x.cancelamento_obs
    from jsonb_to_recordset(p_linhas) as x(chave text, projeto_omie text, contrato text, cod_empresa int, empresa text, cod_unidade int, unidade text, status text, pre_nota boolean, boleto boolean,
         em_cobranca boolean, inicio_cobranca date, data_contrato date, pipedrive text, modo text, codigo_produto text, produto text, valor_fixo numeric, placa_fixo numeric,
         fx1_qtd numeric, fx1_valor numeric, fx2_qtd numeric, fx2_valor numeric, fx3_qtd numeric, fx3_valor numeric, fx4_qtd numeric, fx4_valor numeric, fx5_qtd numeric, fx5_valor numeric,
         kit_valor numeric, kit_qtd numeric, soma_grupo boolean, observacao text, cancelamento_data date, cancelamento_motivo text, cancelamento_obs text)
   where not (upper(x.modo) = 'POR KIT' and exists (select 1 from public.fat_itens k where k.kit_contrato and k.contrato = x.contrato and k.codigo_produto is not distinct from x.codigo_produto and k.status in ('ATIVO', 'SUSPENSO')))   -- kits do contrato já cadastrados no ProFin: não voltam por unidade
     and not (upper(coalesce(x.status, '')) in ('INATIVO', 'CANCELADO', 'IMPLANTAÇÃO', 'IMPLANTACAO', 'APOIO', 'EM TESTES') and not exists (select 1 from public.fat_itens e where e.chave = x.chave))   -- só ATIVO e SUSPENSO entram; quem já está no cadastro continua sendo atualizado (é assim que vira inativo)
  on conflict (chave) do update set
    projeto_omie = excluded.projeto_omie, contrato = excluded.contrato, empresa = excluded.empresa, unidade = excluded.unidade, status = excluded.status, pre_nota = excluded.pre_nota,
    boleto = excluded.boleto, em_cobranca = excluded.em_cobranca, inicio_cobranca = excluded.inicio_cobranca, data_contrato = excluded.data_contrato, pipedrive = excluded.pipedrive,
    modo = excluded.modo, produto = excluded.produto, valor_fixo = excluded.valor_fixo, placa_fixo = excluded.placa_fixo,
    fx1_qtd = excluded.fx1_qtd, fx1_valor = excluded.fx1_valor, fx2_qtd = excluded.fx2_qtd, fx2_valor = excluded.fx2_valor, fx3_qtd = excluded.fx3_qtd, fx3_valor = excluded.fx3_valor,
    fx4_qtd = excluded.fx4_qtd, fx4_valor = excluded.fx4_valor, fx5_qtd = excluded.fx5_qtd, fx5_valor = excluded.fx5_valor,
    kit_valor = excluded.kit_valor, kit_qtd = excluded.kit_qtd, soma_grupo = excluded.soma_grupo, observacao = excluded.observacao,
    cancelamento_data = excluded.cancelamento_data, cancelamento_motivo = excluded.cancelamento_motivo, cancelamento_obs = excluded.cancelamento_obs
   where i.editado_em is null;
  return jsonb_build_object('linhas', v_n, 'novos', v_novos, 'mantidos_por_correcao', v_pulados, 'ignorados_inativos', v_ign);
end $$;

create or replace function public.fat_itens_historico_trg() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  campos text[] := array['status', 'modo', 'projeto_omie', 'contrato', 'codigo_produto', 'produto', 'inicio_cobranca', 'valor_fixo', 'placa_fixo',
    'fx1_qtd', 'fx1_valor', 'fx2_qtd', 'fx2_valor', 'fx3_qtd', 'fx3_valor', 'fx4_qtd', 'fx4_valor', 'fx5_qtd', 'fx5_valor', 'kit_valor', 'kit_qtd',
    'soma_grupo', 'faixa_modo', 'faixa_por_unidade', 'faixa1_por_placa', 'kit_isento', 'desconto_pct', 'desconto_inicio', 'desconto_fim', 'cancelamento_data', 'cancelamento_motivo'];
  n jsonb := to_jsonb(new); o jsonb; m jsonb; v_origem text; v_nome text;
begin
  if tg_op = 'INSERT' then
    if new.origem <> 'profin' then return null; end if;   -- a carga da planilha não gera histórico; só o que entra pelo ProFin
    select p.nome into v_nome from public.profiles p where p.id = auth.uid();
    select coalesce(jsonb_object_agg(k, jsonb_build_object('de', null, 'para', n -> k)), '{}'::jsonb) into m
      from unnest(campos) k where n -> k is not null and n -> k <> 'null'::jsonb and not (k = 'soma_grupo' and (n -> k) = 'false'::jsonb) and not (k = 'faixa_modo' and (n -> k) = '"SUBSTITUI"'::jsonb) and not (k = 'faixa_por_unidade' and (n -> k) = 'false'::jsonb) and not (k = 'faixa1_por_placa' and (n -> k) = 'false'::jsonb) and not (k = 'kit_isento' and (n -> k) = 'false'::jsonb);
    insert into public.fat_itens_historico (item_id, por, por_nome, origem, acao, mudancas) values (new.id, auth.uid(), v_nome, 'profin', 'criado', m);
    return null;
  end if;
  o := to_jsonb(old);
  select coalesce(jsonb_object_agg(k, jsonb_build_object('de', o -> k, 'para', n -> k)), '{}'::jsonb) into m
    from unnest(campos) k where (o -> k) is distinct from (n -> k);
  if m = '{}'::jsonb then return null; end if;
  select p.nome into v_nome from public.profiles p where p.id = auth.uid();
  v_origem := case when new.editado_em is distinct from old.editado_em then 'profin' else 'importacao' end;
  insert into public.fat_itens_historico (item_id, por, por_nome, origem, acao, mudancas) values (new.id, auth.uid(), v_nome, v_origem, 'alterado', m);
  return null;
end $$;

create or replace function public.fat_excecoes(p_competencia date) returns table (
  chave text, tipo text, severidade text, contrato text, empresa text, unidade text, item_id bigint, detalhe text, revisada boolean, revisao text, nota text)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp, (date_trunc('month', p_competencia) + interval '1 month')::date - 1 as fim),
  it as (select i.*, u.placas as uso_placas, (u.cod_unidade is not null) as tem_uso, u.usada_para
           from public.fat_itens i left join public.fat_uso u on u.competencia = (select comp from c) and u.cod_empresa = i.cod_empresa and u.cod_unidade = i.cod_unidade),
  dup as (select cod_unidade, codigo_produto, modo, count(*) as n from public.fat_itens where status = 'ATIVO' group by 1, 2, 3 having count(*) > 1),
  -- preço concentrado: o contrato e serviço tem preço em um item e outras unidades ativas sem preço próprio
  pr as (select contrato, codigo_produto, min(id) as ref_id from it
          where status = 'ATIVO' and not soma_grupo and (fx1_valor is not null or coalesce(placa_fixo, 0) > 0 or coalesce(valor_fixo, 0) > 0 or coalesce(kit_valor, 0) > 0) group by 1, 2),
  sp as (select contrato, codigo_produto, count(*) as n_sem from it
          where status = 'ATIVO' and not soma_grupo and coalesce(uso_placas, 0) > 0 and fx1_valor is null and coalesce(placa_fixo, 0) = 0 and coalesce(valor_fixo, 0) = 0 and coalesce(kit_valor, 0) = 0 group by 1, 2),
  ex as (
    -- cadastro
    select 'status_vazio'::text as tipo, 'alerta'::text as sev, i.contrato, i.empresa, i.unidade, i.id as item_id, 'Item sem status' as detalhe from it i where i.status is null
    union all select 'modo_vazio', 'alerta', i.contrato, i.empresa, i.unidade, i.id, 'Item ativo sem modo de cobrança (valor ' || coalesce(i.produto, 'sem produto') || ')' from it i where i.status = 'ATIVO' and i.modo is null
    union all select 'modo_descontinuado', 'alerta', i.contrato, i.empresa, i.unidade, i.id, 'Modo PLACA/COLABORADOR foi descontinuado: reclassificar' from it i where i.status = 'ATIVO' and i.modo = 'PLACA/COLABORADOR'
    union all select 'produto_vazio', 'alerta', i.contrato, i.empresa, i.unidade, i.id, 'Item ativo sem código de produto (SRV)' from it i where i.status = 'ATIVO' and i.codigo_produto is null and coalesce(i.modo, '') <> 'SEM COBRANÇA'
    union all select 'modo_incorreto', 'alerta', i.contrato, i.empresa, i.unidade, i.id,
           'Modo PLACA-FAIXA sem faixas, mas com valor por placa (R$ ' || public.fat_brl(i.placa_fixo) || '): trocar o modo para PLACA-FIXO' from it i
     where i.status = 'ATIVO' and i.modo = 'PLACA-FAIXA' and i.fx1_valor is null and coalesce(i.placa_fixo, 0) > 0
    union all select 'faixa_concentrada', 'info', i.contrato, i.empresa, i.unidade, i.id,
           'Preço cadastrado só nesta unidade; ' || sp.n_sem || ' outra(s) unidade(s) do mesmo contrato e serviço têm placas e estão sem preço. Se a cobrança é pela soma das placas, marque “somar placas” nos itens'
      from pr join sp on sp.contrato = pr.contrato and sp.codigo_produto is not distinct from pr.codigo_produto join it i on i.id = pr.ref_id
     where i.faixa_por_unidade   -- na regra (soma das placas) preço em um item só é o normal; só é aviso quando a cobrança é por unidade
    union all select 'sem_preco', case when coalesce(i.uso_placas, 0) > 0 or i.modo in ('VALOR FIXO', 'POR KIT') then 'alerta' else 'info' end, i.contrato, i.empresa, i.unidade, i.id,
           'Item ativo (' || i.modo || ') sem o preço necessário no cadastro' from it i
      left join pr on pr.contrato = i.contrato and pr.codigo_produto is not distinct from i.codigo_produto
     where pr.ref_id is null and i.status = 'ATIVO' and not i.soma_grupo and ((i.modo = 'PLACA-FAIXA' and i.fx1_valor is null and coalesce(i.placa_fixo, 0) = 0) or (i.modo = 'PLACA-FIXO' and coalesce(i.placa_fixo, 0) = 0)
            or (i.modo = 'VALOR FIXO' and coalesce(i.valor_fixo, 0) = 0) or (i.modo = 'POR KIT' and (coalesce(i.kit_valor, 0) = 0 or coalesce(i.kit_qtd, 0) = 0)))
    union all select 'sem_contrato', 'alerta', i.contrato, i.empresa, i.unidade, i.id, 'Item ativo sem nº de contrato do Omie' from it i where i.status = 'ATIVO' and (i.contrato is null)
       and not exists (select 1 from public.fat_unidade_sem_vinculo sv where sv.cod_empresa = i.cod_empresa and sv.cod_unidade = i.cod_unidade)
    union all select 'contrato_inexistente', 'alerta', i.contrato, i.empresa, i.unidade, i.id, 'Contrato ' || i.contrato || ' não existe nos contratos importados do Omie' from it i
     where i.status = 'ATIVO' and i.contrato is not null and not exists (select 1 from public.contratos k where k.numero = i.contrato)
    union all select 'contrato_nao_ativo', 'info', i.contrato, i.empresa, i.unidade, i.id, 'Item ativo em contrato ' || lower(k.situacao) || ' no Omie' from it i join public.contratos k on k.numero = i.contrato
     where i.status = 'ATIVO' and k.situacao <> 'Ativo'
    union all select 'inicio_futuro', 'info', i.contrato, i.empresa, i.unidade, i.id, 'Início da cobrança em ' || to_char(i.inicio_cobranca, 'DD/MM/YYYY') || ': ainda não fatura' from it i, c where i.status = 'ATIVO' and i.inicio_cobranca > c.fim
    union all select 'duplicidade', 'info', i.contrato, i.empresa, i.unidade, i.id, 'Há ' || d.n || ' itens ativos iguais (unidade, serviço e modo): conferir duplicidade' from it i join dup d on d.cod_unidade = i.cod_unidade and d.codigo_produto is not distinct from i.codigo_produto and d.modo is not distinct from i.modo where i.status = 'ATIVO'
    union all select 'obs_regra', 'info', i.contrato, i.empresa, i.unidade, i.id, 'Observação indica regra (' || left(i.observacao, 70) || '): conferir se está no cadastro (soma de placas ou desconto)' from it i
     where i.status = 'ATIVO' and not i.revisado and not i.kit_isento and i.observacao ~* '(desconto|isen[cç]|cortesia|gratuit)' and i.desconto_pct is null
    union all select 'soma_placas_obs', 'info', i.contrato, i.empresa, i.unidade, i.id, 'Observação pede soma de placas, mas o item está marcado para cobrar por unidade (exceção)' from it i
     where i.status = 'ATIVO' and not i.soma_grupo and i.faixa_por_unidade and i.observacao ~* '(some|soma|somar|somando)[^.]{0,45}placas'
    -- uso × cadastro
    union all select 'ativo_sem_uso', 'alerta', i.contrato, i.empresa, i.unidade, i.id, 'Item ativo (' || i.modo || ') sem a unidade no consolidado do mês: placas desconhecidas' from it i
     where i.status = 'ATIVO' and not i.tem_uso and i.modo in ('PLACA-FAIXA', 'PLACA-FIXO')
    union all select 'ativo_placas_zero', 'info', i.contrato, i.empresa, i.unidade, i.id, 'Item ativo (' || i.modo || ') com 0 placas no mês' from it i
     where i.status = 'ATIVO' and i.tem_uso and coalesce(i.uso_placas, 0) = 0 and i.modo in ('PLACA-FAIXA', 'PLACA-FIXO')
    union all select 'ativo_fora_operacao', 'alerta', i.contrato, i.empresa, i.unidade, i.id, 'Opslog marca a unidade como ' || i.usada_para || ', mas o item está ATIVO e cobrando' from it i
     where i.status = 'ATIVO' and i.tem_uso and i.usada_para is not null and i.usada_para <> 'OPERACIONAL'
    union all select 'uso_sem_cobranca', case when i.status in ('EM TESTES', 'SUSPENSO') then 'alerta' else 'info' end, i.contrato, i.empresa, i.unidade, i.id,
           'Unidade operacional com ' || i.uso_placas || ' placas, mas o item está ' || coalesce(i.status, 'sem status') || ': ' ||
           case i.status
             when 'SUSPENSO' then 'confirmar se o contrato continua bloqueado de fato; se voltou a operar, reativar (ATIVO); se não, INATIVO'
             when 'INATIVO' then 'verificar o contrato; se for cancelamento, conferir o prazo de aviso prévio e, se já passou, avisar o CX'
             when 'CANCELADO' then 'verificar o prazo de aviso prévio do cancelamento e, se já passou, avisar o CX'
             when 'EM TESTES' then 'decidir caso a caso se já entra na cobrança; se sim, mudar para ATIVO'
             else 'conferir se já deve entrar na cobrança' end
      from it i
     where i.tem_uso and i.usada_para = 'OPERACIONAL' and coalesce(i.uso_placas, 0) > 0 and i.status in ('INATIVO', 'EM TESTES', 'SUSPENSO', 'IMPLANTAÇÃO', 'CANCELADO')
       and not exists (select 1 from public.fat_itens o where o.cod_empresa = i.cod_empresa and o.cod_unidade = i.cod_unidade and o.status = 'ATIVO')
       and i.id = (select min(o.id) from public.fat_itens o where o.cod_empresa = i.cod_empresa and o.cod_unidade = i.cod_unidade)
    union all select 'unidade_nova', case when coalesce(u.usada_para, '') = 'OPERACIONAL' and coalesce(u.placas, 0) > 0 then 'alerta' else 'info' end, null, u.empresa, u.unidade, null::bigint,
           'Unidade do Opslog (' || coalesce(u.placas, 0) || ' placas, ' || coalesce(u.usada_para, '?') || ') que não está no cadastro: cadastrar com os serviços contratados, alinhando antes com o Atendimento qual módulo a unidade usa'
      from public.fat_uso u, c where u.competencia = c.comp
       and not exists (select 1 from public.fat_itens i where i.cod_empresa = u.cod_empresa and i.cod_unidade = u.cod_unidade)
    union all select 'divergencia_prova', 'info', k.contrato, k.cliente, 'contrato', null::bigint, 'Prova real digitada na planilha R$ ' || public.fat_brl(k.prova_real) || ' × calculado pelo ProFin R$ ' || public.fat_brl(k.valor_novo)
      from public.vw_fat_contratos k, c where k.competencia = c.comp and k.prova_real > 0 and abs(k.valor_novo - k.prova_real) > 1 and k.pendentes_manuais = 0
    -- vínculo com o relatório de serviços do Omie (contratos importados): o contrato ativo precisa ter item ativo no cadastro, e o item ativo precisa de contrato ativo
    union all select 'contrato_sem_item_ativo', 'alerta', k.numero, coalesce(cl.nome_fantasia, cl.razao_social), k.numero, null::bigint,
           'Contrato ativo no Omie (R$ ' || public.fat_brl(k.valor_mensal) || ') sem nenhum item ativo no cadastro: cadastre os serviços ou confira se o contrato deve continuar ativo'
      from public.contratos k left join public.clientes cl on cl.cnpj = k.cnpj
     where k.situacao = 'Ativo' and not exists (select 1 from public.fat_itens i where i.contrato = k.numero and i.status = 'ATIVO')
    union all select 'manual_pendente', 'alerta', l.contrato, l.empresa, l.unidade, l.item_id, 'Linha manual (' || coalesce(l.projeto_omie, l.modo) || ') sem valor no ciclo; referência calculada R$ ' || public.fat_brl(l.valor_calc)
      from public.vw_fat_linhas l, c where l.competencia = c.comp and l.pendente_manual
         and not exists (select 1 from public.anuais_contratos an where an.contrato = l.contrato and an.situacao = 'Ativo' and not (extract(month from c.comp)::int = any(an.meses_faturamento))))
  select e.tipo || ':' || coalesce(e.item_id::text, e.empresa || '/' || e.unidade), e.tipo, e.sev, e.contrato, e.empresa, e.unidade, e.item_id, e.detalhe,
         (r.chave is not null), r.status, r.nota
    from ex e left join public.fat_revisoes r on r.competencia = (select comp from c) and r.chave = e.tipo || ':' || coalesce(e.item_id::text, e.empresa || '/' || e.unidade)
   -- ordem total: a leitura em páginas de 1.000 linhas (limite do PostgREST) não pode repetir nem pular exceções
   order by e.tipo, 1, e.detalhe
$$;

create or replace function public.fn_fat_contrato_unidades(p_competencia date, p_contrato text) returns table (
  cod_empresa int, cod_unidade int, empresa text, unidade text, placas int, itens_ativos int, itens int, valor numeric, nova boolean)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  und as (
    select i.cod_empresa, i.cod_unidade from public.fat_itens i where i.contrato = p_contrato and i.cod_unidade is not null
    union select l.cod_empresa, l.cod_unidade from public.fat_unidade_contrato l where l.contrato = p_contrato)
  select u.cod_empresa, u.cod_unidade,
         coalesce((select max(i.empresa) from public.fat_itens i where i.cod_empresa = u.cod_empresa), us.empresa),
         coalesce((select max(i.unidade) from public.fat_itens i where i.cod_empresa = u.cod_empresa and i.cod_unidade = u.cod_unidade), us.unidade),
         coalesce(us.placas, 0)::int,
         (select count(*) from public.fat_itens i where i.contrato = p_contrato and i.cod_empresa = u.cod_empresa and i.cod_unidade = u.cod_unidade and i.status = 'ATIVO')::int,
         (select count(*) from public.fat_itens i where i.contrato = p_contrato and i.cod_empresa = u.cod_empresa and i.cod_unidade = u.cod_unidade)::int,
         coalesce((select sum(l.valor_final) filter (where l.cobra) from public.vw_fat_linhas l where l.competencia = (select comp from c) and l.contrato = p_contrato and l.cod_empresa = u.cod_empresa and l.cod_unidade = u.cod_unidade), 0),
         not exists (select 1 from public.fat_itens i where i.cod_empresa = u.cod_empresa and i.cod_unidade = u.cod_unidade)
    from und u
    left join public.fat_uso us on us.competencia = (select comp from c) and us.cod_empresa = u.cod_empresa and us.cod_unidade = u.cod_unidade
   order by coalesce(us.placas, 0) desc, 3, 4, u.cod_empresa, u.cod_unidade
$$;

create or replace function public.fn_fat_unidades_contrato(p_competencia date) returns table (
  cod_empresa int, cod_unidade int, empresa text, unidade text, usada_para text, nova boolean, itens_ativos int, placas int, contratos text[], situacao text, sugestao text, sugestao_motivo text)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  ativos as (
    select i.cod_empresa, i.cod_unidade, max(i.empresa) as empresa, max(i.unidade) as unidade, count(*)::int as itens_ativos,
           array_remove(array_agg(distinct i.contrato), null) as contratos,
           bool_or(i.contrato is null) as algum_sem
      from public.fat_itens i where i.status = 'ATIVO' and i.cod_unidade is not null group by i.cod_empresa, i.cod_unidade),
  -- unidades do consolidado do mês que ainda não existem no cadastro (nenhum item)
  novas as (
    select u.cod_empresa, u.cod_unidade, u.empresa, u.unidade
      from public.fat_uso u
     where u.competencia = (select comp from c) and not exists (select 1 from public.fat_itens i where i.cod_empresa = u.cod_empresa and i.cod_unidade = u.cod_unidade)),
  base as (
    select a.cod_empresa, a.cod_unidade, a.empresa, a.unidade, false as nova, a.itens_ativos, a.contratos, a.algum_sem from ativos a
    union all
    select n.cod_empresa, n.cod_unidade, n.empresa, n.unidade, true, 0, '{}'::text[], true from novas n),
  lk as (select l.cod_empresa, l.cod_unidade, array_agg(l.contrato order by l.contrato) as contratos from public.fat_unidade_contrato l group by l.cod_empresa, l.cod_unidade),
  und as (
    select b.cod_empresa, b.cod_unidade, b.empresa, b.unidade, b.nova, b.itens_ativos,
           (select array_agg(distinct x order by x) from unnest(array_remove(b.contratos || coalesce(lk.contratos, '{}'::text[]), null)) x) as contratos,
           (case when b.nova then lk.contratos is null else b.algum_sem end) as algum_sem
      from base b left join lk on lk.cod_empresa = b.cod_empresa and lk.cod_unidade = b.cod_unidade),
  -- contrato ATIVO mais usado nas outras unidades da mesma empresa: contado UMA vez por empresa e contrato (antes era uma varredura por unidade)
  emp_ctr as (
    select x.cod_empresa, x.contrato, count(distinct x.cod_unidade) as qtd
      from (select i.contrato, i.cod_empresa, i.cod_unidade from public.fat_itens i where i.status = 'ATIVO' and i.contrato is not null and i.cod_unidade is not null
            union select l.contrato, l.cod_empresa, l.cod_unidade from public.fat_unidade_contrato l) x
      join public.contratos k on k.numero = x.contrato and k.situacao = 'Ativo'
     group by x.cod_empresa, x.contrato),
  viz as (
    select distinct on (u.cod_empresa, u.cod_unidade) u.cod_empresa, u.cod_unidade, e.contrato, e.qtd
      from und u
      join emp_ctr e on e.cod_empresa = u.cod_empresa and not (e.contrato = any (coalesce(u.contratos, '{}'::text[])))
     where u.algum_sem
     order by u.cod_empresa, u.cod_unidade, e.qtd desc, e.contrato),
  -- contrato ATIVO do Omie cujo cliente tem o mesmo nome da empresa (só quando é único): os nomes são normalizados uma vez só, por empresa e por contrato
  cn as materialized (
    select k.numero, public.fat_norm(cl.nome_fantasia) as nf, public.fat_norm(cl.razao_social) as rs
      from public.contratos k join public.clientes cl on cl.cnpj = k.cnpj where k.situacao = 'Ativo'),
  en as materialized (select u.cod_empresa, public.fat_norm(max(u.empresa)) as e from und u where u.algum_sem group by u.cod_empresa),
  nome_emp as (
    select en.cod_empresa, (array_agg(cn.numero order by cn.numero))[1] as contrato, count(*) as qtd
      from en join cn on length(en.e) >= 5 and (cn.nf = en.e or cn.rs = en.e or (length(cn.nf) >= 5 and starts_with(en.e, cn.nf)))
     group by en.cod_empresa),
  nome as (select u.cod_empresa, u.cod_unidade, ne.contrato, ne.qtd from und u join nome_emp ne on ne.cod_empresa = u.cod_empresa where u.algum_sem)
  select u.cod_empresa, u.cod_unidade, u.empresa, u.unidade, us.usada_para, u.nova, u.itens_ativos, coalesce(us.placas, 0)::int, coalesce(u.contratos, '{}'::text[]),
         case when u.algum_sem and sv.cod_unidade is not null then 'sem_vinculo'
              when u.algum_sem then 'sem_contrato'
              when exists (select 1 from unnest(u.contratos) x where not exists (select 1 from public.contratos k where k.numero = x)) then 'inexistente'
              when exists (select 1 from unnest(u.contratos) x join public.contratos k on k.numero = x where k.situacao <> 'Ativo') then 'nao_ativo'
              when cardinality(u.contratos) > 1 then 'varios' else 'ok' end,
         case when viz.contrato is not null then viz.contrato when nome.qtd = 1 then nome.contrato end,
         case when viz.contrato is not null then 'Contrato de ' || viz.qtd || ' outra(s) unidade(s) da empresa' when nome.qtd = 1 then 'Nome do cliente no Omie igual ao da empresa' end
    from und u
    left join public.fat_uso us on us.competencia = (select comp from c) and us.cod_empresa = u.cod_empresa and us.cod_unidade = u.cod_unidade
    left join viz on viz.cod_empresa = u.cod_empresa and viz.cod_unidade = u.cod_unidade
    left join nome on nome.cod_empresa = u.cod_empresa and nome.cod_unidade = u.cod_unidade
    left join public.fat_unidade_sem_vinculo sv on sv.cod_empresa = u.cod_empresa and sv.cod_unidade = u.cod_unidade
   order by u.empresa, u.unidade, u.cod_empresa, u.cod_unidade
$$;

create or replace function public.fn_fat_unidades(p_competencia date) returns table (
  cod_empresa int, cod_unidade int, empresa text, unidade text, usada_para text, nova boolean, itens_ativos int, itens_suspensos int, itens_inativos int, placas int, contratos text[], servicos text, sem_vinculo boolean)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  it as (
    select i.cod_empresa, i.cod_unidade, max(i.empresa) as empresa, max(i.unidade) as unidade,
           (count(*) filter (where i.status = 'ATIVO'))::int as itens_ativos, (count(*) filter (where i.status = 'SUSPENSO'))::int as itens_suspensos, (count(*) filter (where i.status = 'INATIVO'))::int as itens_inativos,
           array_remove(array_agg(distinct i.contrato), null) as contratos,
           string_agg(distinct i.codigo_produto, ', ') filter (where i.status in ('ATIVO', 'SUSPENSO')) as servicos
      from public.fat_itens i where i.status in ('ATIVO', 'SUSPENSO', 'INATIVO') and i.cod_unidade is not null group by i.cod_empresa, i.cod_unidade),
  lk as (select l.cod_empresa, l.cod_unidade, array_agg(l.contrato order by l.contrato) as contratos from public.fat_unidade_contrato l group by l.cod_empresa, l.cod_unidade),
  novas as (
    select u.cod_empresa, u.cod_unidade, u.empresa, u.unidade from public.fat_uso u
     where u.competencia = (select comp from c) and u.usada_para = 'OPERACIONAL' and coalesce(u.placas, 0) > 0
       and not exists (select 1 from public.fat_itens i where i.cod_empresa = u.cod_empresa and i.cod_unidade = u.cod_unidade)),
  base as (
    select it.cod_empresa, it.cod_unidade, it.empresa, it.unidade, false as nova, it.itens_ativos, it.itens_suspensos, it.itens_inativos, it.contratos, it.servicos from it
    union all
    select n.cod_empresa, n.cod_unidade, n.empresa, n.unidade, true, 0, 0, 0, '{}'::text[], null::text from novas n)
  select b.cod_empresa, b.cod_unidade, b.empresa, b.unidade, us.usada_para, b.nova, b.itens_ativos, b.itens_suspensos, b.itens_inativos, coalesce(us.placas, 0)::int,
         coalesce((select array_agg(distinct x order by x) from unnest(array_remove(b.contratos || coalesce(lk.contratos, '{}'::text[]), null)) x), '{}'::text[]), b.servicos,
         (sv.cod_unidade is not null)
    from base b
    left join lk on lk.cod_empresa = b.cod_empresa and lk.cod_unidade = b.cod_unidade
    left join public.fat_unidade_sem_vinculo sv on sv.cod_empresa = b.cod_empresa and sv.cod_unidade = b.cod_unidade
    left join public.fat_uso us on us.competencia = (select comp from c) and us.cod_empresa = b.cod_empresa and us.cod_unidade = b.cod_unidade
   order by b.empresa, b.unidade, b.cod_empresa, b.cod_unidade
$$;

create or replace function public.fat_kits_contrato_definir(p_contrato text, p_codigo_produto text, p_produto text, p_linhas jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  l record; v_cod text := upper(nullif(trim(coalesce(p_codigo_produto, '')), '')); v_prod text; v_proj text; v_emp text; v_ids bigint[] := '{}'; v_id bigint; v_rem bigint[];
  v_cri int := 0; v_alt int := 0; v_ant int := 0; v_exc jsonb; v_kits numeric; v_valor numeric;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para alterar o cadastro do faturamento.' using errcode = '42501'; end if;
  if nullif(trim(coalesce(p_contrato, '')), '') is null then raise exception 'Informe o contrato dos kits.'; end if;
  if v_cod is null then raise exception 'Informe o código do serviço (SRV) dos kits.'; end if;
  if p_linhas is null or jsonb_typeof(p_linhas) <> 'array' then raise exception 'Informe as linhas de kit.'; end if;
  select coalesce(cl.nome_fantasia, cl.razao_social) into v_emp from public.contratos k left join public.clientes cl on cl.cnpj = k.cnpj where k.numero = p_contrato;
  if not found then raise exception 'O contrato % não existe nos contratos importados do Omie.', p_contrato; end if;
  v_prod := coalesce(nullif(trim(coalesce(p_produto, '')), ''), (select max(i.produto) from public.fat_itens i where i.codigo_produto = v_cod and i.produto is not null));
  select p.projeto_omie into v_proj from public.fat_contrato_projeto p where p.contrato = p_contrato;
  if v_proj is null then select max(i.projeto_omie) into v_proj from public.fat_itens i where i.contrato = p_contrato and i.projeto_omie is not null; end if;

  for l in select * from jsonb_to_recordset(p_linhas) as x(id bigint, valor numeric, qtd numeric, isento boolean, observacao text) loop
    if coalesce(l.qtd, 0) <= 0 then raise exception 'A quantidade de kits de cada linha deve ser maior que zero.'; end if;
    if coalesce(l.valor, 0) <= 0 then raise exception 'O valor do kit de cada linha deve ser maior que zero (nos kits isentos, informe o valor de tabela).'; end if;
    if l.id is not null then
      select i.id into v_id from public.fat_itens i where i.id = l.id and i.kit_contrato and i.contrato = p_contrato and i.codigo_produto is not distinct from v_cod;
      if not found then raise exception 'A linha de kit % não pertence a este contrato e serviço.', l.id; end if;
      update public.fat_itens i set kit_valor = l.valor, kit_qtd = l.qtd, kit_isento = coalesce(l.isento, false), observacao = nullif(trim(coalesce(l.observacao, '')), ''),
             status = 'ATIVO', produto = coalesce(v_prod, i.produto), editado_em = now(), editado_por = auth.uid()
       where i.id = v_id and (i.kit_valor, i.kit_qtd, i.kit_isento, i.observacao, i.status) is distinct from (l.valor, l.qtd, coalesce(l.isento, false), nullif(trim(coalesce(l.observacao, '')), ''), 'ATIVO');
      if found then v_alt := v_alt + 1; end if;
    else
      insert into public.fat_itens (chave, projeto_omie, contrato, cod_empresa, empresa, cod_unidade, unidade, status, modo, codigo_produto, produto, kit_valor, kit_qtd, kit_isento, kit_contrato, observacao, origem, editado_em, editado_por)
      values ('KIT|' || p_contrato || '|' || v_cod || '|' || md5(random()::text || clock_timestamp()::text), v_proj, p_contrato, null, v_emp, null, 'Kits do contrato', 'ATIVO', 'POR KIT', v_cod, v_prod,
              l.valor, l.qtd, coalesce(l.isento, false), true, nullif(trim(coalesce(l.observacao, '')), ''), 'profin', now(), auth.uid())
      returning id into v_id;
      v_cri := v_cri + 1;
    end if;
    v_ids := v_ids || v_id;
  end loop;

  -- linhas que saíram da lista
  select array_agg(i.id) into v_rem from public.fat_itens i
   where i.kit_contrato and i.contrato = p_contrato and i.codigo_produto is not distinct from v_cod and i.status in ('ATIVO', 'SUSPENSO') and i.id <> all (v_ids);
  if v_rem is not null then v_exc := public.fat_itens_excluir(to_jsonb(v_rem)); end if;

  -- os kits por unidade antigos deste contrato e serviço deixam de contar (agora valem as linhas do contrato)
  for v_id in select i.id from public.fat_itens i where i.contrato = p_contrato and i.codigo_produto is not distinct from v_cod and i.modo = 'POR KIT' and not i.kit_contrato and i.status = 'ATIVO' order by i.id loop
    perform public.fat_atualizar_item(v_id, jsonb_build_object('status', 'INATIVO'));
    v_ant := v_ant + 1;
  end loop;

  select coalesce(sum(i.kit_qtd), 0), coalesce(sum(i.kit_qtd * i.kit_valor) filter (where not i.kit_isento), 0) into v_kits, v_valor
    from public.fat_itens i where i.kit_contrato and i.contrato = p_contrato and i.codigo_produto is not distinct from v_cod and i.status = 'ATIVO';
  return jsonb_build_object('criadas', v_cri, 'alteradas', v_alt, 'removidas', coalesce(cardinality(v_rem), 0), 'kits_por_unidade_desativados', v_ant, 'kits', v_kits, 'valor', v_valor);
end $$;

create or replace function public.fat_kits_converter(p_contrato text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  g record; v_lin jsonb; v_comp date; v_conv int := 0; v_sem int := 0; v_itens int := 0; v_trava jsonb := '[]'::jsonb;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para alterar o cadastro do faturamento.' using errcode = '42501'; end if;
  select max(l.competencia) into v_comp from public.fat_linhas l;
  for g in select i.contrato, i.codigo_produto, max(i.produto) as produto, count(*)::int as n from public.fat_itens i
            where i.modo = 'POR KIT' and not i.kit_contrato and i.status = 'ATIVO' and i.contrato is not null and i.codigo_produto is not null and (p_contrato is null or i.contrato = p_contrato)
            group by i.contrato, i.codigo_produto order by i.contrato, i.codigo_produto loop
    if exists (select 1 from public.fat_andamento a where a.competencia = v_comp and a.contrato = g.contrato and (a.conferido or a.faturado)) then
      v_trava := v_trava || to_jsonb(g.contrato || ' / ' || g.codigo_produto); continue;
    end if;
    select jsonb_agg(jsonb_build_object('valor', t.valor, 'qtd', t.qtd) order by t.valor) into v_lin
      from (select i.kit_valor as valor, sum(i.kit_qtd) as qtd from public.fat_itens i
             where i.contrato = g.contrato and i.codigo_produto = g.codigo_produto and i.modo = 'POR KIT' and not i.kit_contrato and i.status = 'ATIVO' and coalesce(i.kit_valor, 0) > 0 and coalesce(i.kit_qtd, 0) > 0
             group by i.kit_valor) t;
    if v_lin is null then v_sem := v_sem + 1; continue; end if;
    perform public.fat_kits_contrato_definir(g.contrato, g.codigo_produto, g.produto, v_lin);
    v_conv := v_conv + 1; v_itens := v_itens + g.n;
  end loop;
  return jsonb_build_object('convertidos', v_conv, 'itens_por_unidade', v_itens, 'sem_preco_ou_quantidade', v_sem, 'travados', v_trava);
end $$;

revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;
revoke execute on function public.fat_itens_historico_trg() from authenticated;
revoke execute on function public.fat_itens_contrato_padrao_trg() from authenticated;
do $$ begin revoke execute on function public.fat_itens_projeto_contrato_trg() from authenticated; exception when undefined_function then null; end $$;
revoke execute on function public.casos_titulos_trg() from authenticated;

notify pgrst, 'reload schema';

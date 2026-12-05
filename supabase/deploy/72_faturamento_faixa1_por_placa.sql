-- ProFin — atualização 0072 (faturamento: a primeira faixa pode ser valor fixo até X placas OU valor por placa até X placas). Para bancos que JÁ rodaram 0071. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0072 — Faturamento: a PRIMEIRA faixa do PLACA-FAIXA pode ser valor fixo até X placas (como era) ou valor POR PLACA até X placas.
-- Novo campo fat_itens.faixa1_por_placa (padrão false = valor fixo até X placas):
--   • false: até o limite da FX1 cobra o valor da FX1 inteiro (piso fixo); passou, vale a regra do modelo da faixa (substitui ou placa adicional).
--   • true:  até o limite da FX1 cobra placas × valor da FX1 (valor por unidade de placa); passou do limite, no modelo SUBSTITUI todas as placas × valor da faixa em que cair;
--            no modelo ADICIONAL as placas até o limite saem a valor da FX1 e só o excedente vai para a faixa seguinte.
-- fat_servico_unidades_definir aceita kit_qtd em cada unidade (serviço POR KIT): cria, reativa ou ajusta a quantidade de kits de cada unidade.
-- fat_preco ganha o parâmetro p_faixa1_por_placa (18 argumentos); fat_calcular, edição, histórico, cadastro e “unidades do serviço” passam a levar o campo.
-- Pode ser rodado de novo sem erro.

alter table public.fat_itens add column if not exists faixa1_por_placa boolean not null default false;

create or replace function public.fat_preco(
  p_modo text, p_valor_fixo numeric, p_placa_fixo numeric,
  p_fx1q numeric, p_fx1v numeric, p_fx2q numeric, p_fx2v numeric, p_fx3q numeric, p_fx3v numeric, p_fx4q numeric, p_fx4v numeric, p_fx5q numeric, p_fx5v numeric,
  p_kit_valor numeric, p_kit_qtd numeric, p_placas numeric, p_faixa_modo text, p_faixa1_por_placa boolean)
returns table (valor numeric, faixa text, memoria text)
language sql immutable as $$
  with pl as (select coalesce(p_placas, 0) as n),
  fxs as (
    select f.n, f.qtd, f.valor
      from (values (1, p_fx1q, p_fx1v), (2, p_fx2q, p_fx2v), (3, p_fx3q, p_fx3v), (4, p_fx4q, p_fx4v), (5, p_fx5q, p_fx5v)) as f(n, qtd, valor)
     where f.valor is not null and f.qtd is not null),
  fx as (
    select f.n, f.qtd, f.valor from fxs f, pl
     order by (f.qtd >= pl.n) desc, case when f.qtd >= pl.n then f.n else -f.n end
     limit 1),
  ad as (
    select f.n, f.valor, f.qtd,
           greatest(0, case when lead(f.n) over (order by f.n) is null then (select n from pl) else least((select n from pl), f.qtd) end - coalesce(lag(f.qtd) over (order by f.n), 0)) as qtd_faixa
      from fxs f),
  adc as (select a.n, a.valor, a.qtd_faixa from ad a where a.n >= 2),
  adicional as (
    select (select case when coalesce(p_faixa1_por_placa, false) then f.valor * least((select n from pl), f.qtd) else f.valor end from fxs f where f.n = 1) as piso, (select f.qtd from fxs f where f.n = 1) as piso_qtd,
           coalesce((select sum(c.qtd_faixa * c.valor) from adc c), 0) as extra,
           (select string_agg(c.qtd_faixa::int::text || ' placa(s) × R$ ' || public.fat_brl(c.valor) || ' (FX' || c.n || ')', ' + ' order by c.n) from adc c where c.qtd_faixa > 0) as txt)
  select case p_modo
           when 'VALOR FIXO'   then round(coalesce(p_valor_fixo, 0), 2)
           when 'PLACA-FIXO'   then round((select n from pl) * coalesce(p_placa_fixo, 0), 2)
           when 'POR KIT'      then round(coalesce(p_kit_valor, 0) * coalesce(p_kit_qtd, 0), 2)
           when 'PLACA-FAIXA'  then case when p_faixa_modo = 'ADICIONAL' and exists (select 1 from fxs)
                                         then round(coalesce((select piso from adicional), 0) + (select extra from adicional), 2)
                                         else (select case when fx.n = 1 then round(case when coalesce(p_faixa1_por_placa, false) then (select n from pl) * fx.valor else fx.valor end, 2) else round((select n from pl) * fx.valor, 2) end from fx) end
           else 0 end,
         case when p_modo = 'PLACA-FAIXA' then (select 'FX' || fx.n from fx) end,
         case p_modo
           when 'VALOR FIXO'  then 'Valor fixo mensal'
           when 'PLACA-FIXO'  then (select n from pl)::text || ' placas × R$ ' || public.fat_brl(coalesce(p_placa_fixo, 0))
           when 'POR KIT'     then coalesce(p_kit_qtd, 0)::text || ' kit(s) × R$ ' || public.fat_brl(coalesce(p_kit_valor, 0))
           when 'PLACA-FAIXA' then case
             when p_faixa_modo = 'ADICIONAL' and exists (select 1 from fxs) then
               case when (select txt from adicional) is null then (case when coalesce(p_faixa1_por_placa, false) then 'FX1: ' || (select n from pl)::text || ' placas × R$ ' || public.fat_brl((select valor from fxs where n = 1)) else 'FX1 (piso fixo, até ' || (select piso_qtd from adicional)::int || ' placas)' end)
                    else 'Faixa adicional: ' || array_to_string(array_remove(array[
                           case when (select piso from adicional) is not null then (case when coalesce(p_faixa1_por_placa, false) then 'FX1: ' || least((select n from pl), (select piso_qtd from adicional))::int || ' placas × R$ ' || public.fat_brl((select valor from fxs where n = 1)) || ' (até ' || (select piso_qtd from adicional)::int || ' placas)' else 'piso R$ ' || public.fat_brl((select piso from adicional)) || ' (até ' || (select piso_qtd from adicional)::int || ' placas)' end) end,
                           (select txt from adicional)], null), ' + ') end
             else (select case when fx.n = 1 then (case when coalesce(p_faixa1_por_placa, false) then 'FX1: ' || (select n from pl)::text || ' placas × R$ ' || public.fat_brl(fx.valor) else 'FX1 (piso fixo, até ' || fx.qtd::int || ' placas)' end)
                               else 'FX' || fx.n || ': ' || (select n from pl)::text || ' placas × R$ ' || public.fat_brl(fx.valor) end from fx) end
           else 'Sem cobrança' end
$$;

create or replace function public.fat_calcular(p_competencia date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_comp date := date_trunc('month', p_competencia)::date;
  v_fim  date := (date_trunc('month', p_competencia) + interval '1 month')::date - 1;
  v_ant  date := (date_trunc('month', p_competencia) - interval '1 month')::date;
  v_n int; v_uso int; v_uso_ant boolean; v_hist_ant boolean; v_lin_ant boolean;
begin
  if auth.uid() is not null and not public.has_role('admin', 'analista') then raise exception 'Sem permissão para calcular o faturamento.' using errcode = '42501'; end if;
  select count(*) into v_uso from public.fat_uso where competencia = v_comp;
  select exists (select 1 from public.fat_uso where competencia = v_ant) into v_uso_ant;
  select exists (select 1 from public.fat_hist where competencia = v_ant and origem = 'planilha') into v_hist_ant;
  select exists (select 1 from public.fat_linhas where competencia = v_ant) into v_lin_ant;   -- mês anterior já calculado no ProFin: é ele a base da comparação
  if v_uso = 0 then raise exception 'Importe o consolidado do mês % antes de calcular.', to_char(v_comp, 'MM/YYYY'); end if;
  delete from public.fat_linhas where competencia = v_comp;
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
           (i.status = 'ATIVO' and (i.inicio_cobranca is null or i.inicio_cobranca <= v_fim)) as cobra,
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
         case when not c.cobra then 'Não cobra: status ' || coalesce(c.status, 'vazio')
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
  return jsonb_build_object('competencia', v_comp, 'linhas', v_n, 'uso_anterior', v_uso_ant);
end $$;

create or replace function public.fat_atualizar_item(p_id bigint, p_campos jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare r public.fat_itens;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para corrigir o cadastro do faturamento.' using errcode = '42501'; end if;
  r := jsonb_populate_record(null::public.fat_itens, p_campos);
  if p_campos ? 'cancelamento_motivo' and nullif(trim(coalesce(r.cancelamento_motivo, '')), '') is not null
     and not exists (select 1 from public.fat_motivos_cancelamento m where m.motivo = trim(r.cancelamento_motivo) and m.ativo)
     and trim(r.cancelamento_motivo) is distinct from (select i.cancelamento_motivo from public.fat_itens i where i.id = p_id) then
    raise exception 'Motivo de cancelamento inválido: %. Use um motivo da lista.', r.cancelamento_motivo;
  end if;
  update public.fat_itens i set
    status = case when p_campos ? 'status' then r.status else i.status end,
    modo = case when p_campos ? 'modo' then r.modo else i.modo end,
    projeto_omie = case when p_campos ? 'projeto_omie' then r.projeto_omie else i.projeto_omie end,
    contrato = case when p_campos ? 'contrato' then r.contrato else i.contrato end,
    codigo_produto = case when p_campos ? 'codigo_produto' then r.codigo_produto else i.codigo_produto end,
    produto = case when p_campos ? 'produto' then r.produto else i.produto end,
    inicio_cobranca = case when p_campos ? 'inicio_cobranca' then r.inicio_cobranca else i.inicio_cobranca end,
    valor_fixo = case when p_campos ? 'valor_fixo' then r.valor_fixo else i.valor_fixo end,
    placa_fixo = case when p_campos ? 'placa_fixo' then r.placa_fixo else i.placa_fixo end,
    fx1_qtd = case when p_campos ? 'fx1_qtd' then r.fx1_qtd else i.fx1_qtd end, fx1_valor = case when p_campos ? 'fx1_valor' then r.fx1_valor else i.fx1_valor end,
    fx2_qtd = case when p_campos ? 'fx2_qtd' then r.fx2_qtd else i.fx2_qtd end, fx2_valor = case when p_campos ? 'fx2_valor' then r.fx2_valor else i.fx2_valor end,
    fx3_qtd = case when p_campos ? 'fx3_qtd' then r.fx3_qtd else i.fx3_qtd end, fx3_valor = case when p_campos ? 'fx3_valor' then r.fx3_valor else i.fx3_valor end,
    fx4_qtd = case when p_campos ? 'fx4_qtd' then r.fx4_qtd else i.fx4_qtd end, fx4_valor = case when p_campos ? 'fx4_valor' then r.fx4_valor else i.fx4_valor end,
    fx5_qtd = case when p_campos ? 'fx5_qtd' then r.fx5_qtd else i.fx5_qtd end, fx5_valor = case when p_campos ? 'fx5_valor' then r.fx5_valor else i.fx5_valor end,
    kit_valor = case when p_campos ? 'kit_valor' then r.kit_valor else i.kit_valor end, kit_qtd = case when p_campos ? 'kit_qtd' then r.kit_qtd else i.kit_qtd end,
    faixa_modo = case when p_campos ? 'faixa_modo' then coalesce(nullif(upper(trim(coalesce(r.faixa_modo, ''))), ''), 'SUBSTITUI') else i.faixa_modo end,
    faixa1_por_placa = case when p_campos ? 'faixa1_por_placa' then coalesce(r.faixa1_por_placa, false) else i.faixa1_por_placa end,
    faixa_por_unidade = case when p_campos ? 'faixa_por_unidade' then coalesce(r.faixa_por_unidade, false) else i.faixa_por_unidade end,
    soma_grupo = case when p_campos ? 'soma_grupo' then coalesce(r.soma_grupo, false) else i.soma_grupo end,
    desconto_pct = case when p_campos ? 'desconto_pct' then r.desconto_pct else i.desconto_pct end,
    desconto_inicio = case when p_campos ? 'desconto_inicio' then r.desconto_inicio else i.desconto_inicio end,
    desconto_fim = case when p_campos ? 'desconto_fim' then r.desconto_fim else i.desconto_fim end,
    observacao = case when p_campos ? 'observacao' then r.observacao else i.observacao end,
    cancelamento_data = case when p_campos ? 'cancelamento_data' then r.cancelamento_data else i.cancelamento_data end,
    cancelamento_motivo = case when p_campos ? 'cancelamento_motivo' then nullif(trim(coalesce(r.cancelamento_motivo, '')), '') else i.cancelamento_motivo end,
    cancelamento_obs = case when p_campos ? 'cancelamento_obs' then nullif(trim(coalesce(r.cancelamento_obs, '')), '') else i.cancelamento_obs end,
    revisado = case when p_campos ? 'revisado' then coalesce(r.revisado, false) else i.revisado end,
    editado_em = now(), editado_por = auth.uid()
   where i.id = p_id;
  if not found then raise exception 'Item % não encontrado.', p_id; end if;
end $$;

create or replace function public.fat_itens_historico_trg() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  campos text[] := array['status', 'modo', 'projeto_omie', 'contrato', 'codigo_produto', 'produto', 'inicio_cobranca', 'valor_fixo', 'placa_fixo',
    'fx1_qtd', 'fx1_valor', 'fx2_qtd', 'fx2_valor', 'fx3_qtd', 'fx3_valor', 'fx4_qtd', 'fx4_valor', 'fx5_qtd', 'fx5_valor', 'kit_valor', 'kit_qtd',
    'soma_grupo', 'faixa_modo', 'faixa_por_unidade', 'faixa1_por_placa', 'desconto_pct', 'desconto_inicio', 'desconto_fim', 'cancelamento_data', 'cancelamento_motivo'];
  n jsonb := to_jsonb(new); o jsonb; m jsonb; v_origem text; v_nome text;
begin
  if tg_op = 'INSERT' then
    if new.origem <> 'profin' then return null; end if;   -- a carga da planilha não gera histórico; só o que entra pelo ProFin
    select p.nome into v_nome from public.profiles p where p.id = auth.uid();
    select coalesce(jsonb_object_agg(k, jsonb_build_object('de', null, 'para', n -> k)), '{}'::jsonb) into m
      from unnest(campos) k where n -> k is not null and n -> k <> 'null'::jsonb and not (k = 'soma_grupo' and (n -> k) = 'false'::jsonb) and not (k = 'faixa_modo' and (n -> k) = '"SUBSTITUI"'::jsonb) and not (k = 'faixa_por_unidade' and (n -> k) = 'false'::jsonb) and not (k = 'faixa1_por_placa' and (n -> k) = 'false'::jsonb);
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

create or replace function public.fat_criar_itens(p_itens jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  x jsonb; r public.fat_itens; v_emp text; v_uni text; v_prefixo text; v_n int; v_id bigint; v_ids bigint[] := '{}';
  v_manual boolean; v_dup boolean;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para cadastrar clientes e serviços do faturamento.' using errcode = '42501'; end if;
  if p_itens is null or jsonb_typeof(p_itens) <> 'array' or jsonb_array_length(p_itens) = 0 then raise exception 'Informe ao menos um serviço para cadastrar.'; end if;
  for x in select * from jsonb_array_elements(p_itens) loop
    r := jsonb_populate_record(null::public.fat_itens, x);
    if r.cod_empresa is null or r.cod_unidade is null then raise exception 'Informe o código da empresa e o da unidade (os mesmos do Opslog).'; end if;
    r.status := coalesce(nullif(trim(coalesce(r.status, '')), ''), 'ATIVO');
    if r.modo is null then raise exception 'Escolha o modo de cobrança de cada serviço.'; end if;
    r.codigo_produto := nullif(trim(coalesce(r.codigo_produto, '')), '');
    if r.codigo_produto is null and r.modo <> 'SEM COBRANÇA' then raise exception 'Informe o código do serviço (SRV) de cada item.'; end if;
    select i.empresa into v_emp from public.fat_itens i where i.cod_empresa = r.cod_empresa and i.empresa is not null limit 1;
    select i.unidade into v_uni from public.fat_itens i where i.cod_empresa = r.cod_empresa and i.cod_unidade = r.cod_unidade and i.unidade is not null limit 1;
    r.empresa := coalesce(v_emp, nullif(trim(coalesce(r.empresa, '')), ''));
    r.unidade := coalesce(v_uni, nullif(trim(coalesce(r.unidade, '')), ''));
    if r.empresa is null or r.unidade is null then raise exception 'Informe o nome da empresa e o da unidade.'; end if;
    r.contrato := nullif(trim(coalesce(r.contrato, '')), '');
    v_manual := r.modo = 'COLABORADOR' or coalesce(r.projeto_omie, '') ilike 'valida%' or coalesce(r.projeto_omie, '') ilike 'projeto 30%';
    if r.status = 'ATIVO' and not v_manual and not coalesce(r.soma_grupo, false)
       and not (r.modo = 'PLACA-FAIXA' and not coalesce(r.faixa_por_unidade, false) and r.contrato is not null   -- unidade nova num contrato/serviço que já tem a faixa: soma as placas, não precisa de preço próprio
                and exists (select 1 from public.fat_itens p where p.contrato = r.contrato and p.codigo_produto is not distinct from r.codigo_produto and p.status = 'ATIVO' and (p.fx1_valor is not null or coalesce(p.placa_fixo, 0) > 0))) then
      if r.modo = 'VALOR FIXO' and coalesce(r.valor_fixo, 0) <= 0 then raise exception 'Informe o valor fixo do serviço %.', r.codigo_produto; end if;
      if r.modo = 'PLACA-FIXO' and coalesce(r.placa_fixo, 0) <= 0 then raise exception 'Informe o valor por placa do serviço %.', r.codigo_produto; end if;
      if r.modo = 'POR KIT' and (coalesce(r.kit_valor, 0) <= 0 or coalesce(r.kit_qtd, 0) <= 0) then raise exception 'Informe o valor e a quantidade de kits do serviço %.', r.codigo_produto; end if;
      if r.modo = 'PLACA-FAIXA' and (r.fx1_qtd is null or r.fx1_valor is null) and coalesce(r.placa_fixo, 0) <= 0 then raise exception 'Informe as faixas (piso e valor por placa) do serviço %.', r.codigo_produto; end if;
    end if;
    v_dup := r.status = 'ATIVO' and exists (select 1 from public.fat_itens i where i.cod_empresa = r.cod_empresa and i.cod_unidade = r.cod_unidade and i.codigo_produto is not distinct from r.codigo_produto and i.status = 'ATIVO');
    if v_dup and not coalesce((x ->> 'permitir_duplicado')::boolean, false) then
      raise exception 'A unidade % já tem o serviço % ativo no cadastro. Corrija o item existente em vez de criar outro.', r.unidade, coalesce(r.codigo_produto, '(sem código)');
    end if;
    v_prefixo := r.cod_empresa || '|' || r.cod_unidade || '|' || coalesce(r.codigo_produto, '');
    select coalesce(max(substring(i.chave from '[0-9]+$')::int), 0) + 1 into v_n from public.fat_itens i where starts_with(i.chave, v_prefixo || '|') and i.chave ~ '\|[0-9]+$';
    insert into public.fat_itens (chave, projeto_omie, contrato, cod_empresa, empresa, cod_unidade, unidade, status, pre_nota, boleto, em_cobranca, inicio_cobranca, data_contrato, pipedrive,
           modo, codigo_produto, produto, valor_fixo, placa_fixo, fx1_qtd, fx1_valor, fx2_qtd, fx2_valor, fx3_qtd, fx3_valor, fx4_qtd, fx4_valor, fx5_qtd, fx5_valor,
           kit_valor, kit_qtd, soma_grupo, faixa_modo, faixa_por_unidade, faixa1_por_placa, desconto_pct, desconto_inicio, desconto_fim, observacao, origem, editado_em, editado_por)
    values (v_prefixo || '|' || v_n, r.projeto_omie, r.contrato, r.cod_empresa, r.empresa, r.cod_unidade, r.unidade, r.status, r.pre_nota, r.boleto, coalesce(r.em_cobranca, r.status = 'ATIVO'), r.inicio_cobranca, r.data_contrato, r.pipedrive,
           r.modo, r.codigo_produto, nullif(trim(coalesce(r.produto, '')), ''), r.valor_fixo, r.placa_fixo, r.fx1_qtd, r.fx1_valor, r.fx2_qtd, r.fx2_valor, r.fx3_qtd, r.fx3_valor, r.fx4_qtd, r.fx4_valor, r.fx5_qtd, r.fx5_valor,
           r.kit_valor, r.kit_qtd, coalesce(r.soma_grupo, false), coalesce(nullif(upper(trim(coalesce(r.faixa_modo, ''))), ''), 'SUBSTITUI'), coalesce(r.faixa_por_unidade, false), coalesce(r.faixa1_por_placa, false), r.desconto_pct, r.desconto_inicio, r.desconto_fim, nullif(trim(coalesce(r.observacao, '')), ''), 'profin', now(), auth.uid())
    returning id into v_id;
    v_ids := v_ids || v_id;
  end loop;
  return jsonb_build_object('criados', coalesce(array_length(v_ids, 1), 0), 'ids', to_jsonb(v_ids));
end $$;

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
      from (select distinct codigo_produto, cod_empresa, cod_unidade from its where status = 'ATIVO') a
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

create or replace function public.fat_servico_unidades_definir(p_contrato text, p_codigo_produto text, p_unidades jsonb, p_status text default 'ATIVO') returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  ref jsonb; u record; v_item public.fat_itens; v_cri int := 0; v_rea int := 0; v_des int := 0; v_man int := 0; v_alt int := 0; v_kits jsonb; v_emp text; v_uni text; v_novos jsonb := '[]'::jsonb;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para corrigir o cadastro do faturamento.' using errcode = '42501'; end if;
  if p_status not in ('ATIVO', 'SUSPENSO') then raise exception 'Status inválido: use ATIVO ou SUSPENSO.'; end if;
  if p_unidades is null or jsonb_typeof(p_unidades) <> 'array' then raise exception 'Informe as unidades do serviço.'; end if;
  select to_jsonb(i) into ref from public.fat_itens i
   where i.contrato = p_contrato and i.codigo_produto is not distinct from p_codigo_produto and i.status in ('ATIVO', 'SUSPENSO')
   order by (i.status <> 'ATIVO'), (i.fx1_valor is null and i.valor_fixo is null and i.placa_fixo is null and i.kit_valor is null), i.id limit 1;
  if not found then raise exception 'O serviço % não existe no contrato %: adicione o serviço ao contrato primeiro.', coalesce(p_codigo_produto, '(sem código)'), p_contrato; end if;

  -- cada unidade pode trazer a própria quantidade de kits (kit_qtd): nos serviços POR KIT a quantidade vem de cada unidade
  for u in select distinct on (x.cod_empresa, x.cod_unidade) x.cod_empresa, x.cod_unidade, x.kit_qtd from jsonb_to_recordset(p_unidades) as x(cod_empresa int, cod_unidade int, kit_qtd numeric) where x.cod_empresa is not null and x.cod_unidade is not null order by x.cod_empresa, x.cod_unidade loop
    if u.kit_qtd is not null and u.kit_qtd <= 0 then raise exception 'A quantidade de kits da unidade % deve ser maior que zero.', u.cod_unidade; end if;
    select i.* into v_item from public.fat_itens i
     where i.contrato = p_contrato and i.codigo_produto is not distinct from p_codigo_produto and i.cod_empresa = u.cod_empresa and i.cod_unidade = u.cod_unidade
     order by (i.status in ('ATIVO', 'SUSPENSO')) desc, i.id desc limit 1;
    v_kits := case when u.kit_qtd is not null then jsonb_build_object('kit_qtd', u.kit_qtd) else '{}'::jsonb end;
    if found and v_item.status in ('ATIVO', 'SUSPENSO') then
      if v_item.modo = 'POR KIT' and u.kit_qtd is not null and v_item.kit_qtd is distinct from u.kit_qtd then perform public.fat_atualizar_item(v_item.id, v_kits); v_alt := v_alt + 1; else v_man := v_man + 1; end if;
    elsif found then perform public.fat_atualizar_item(v_item.id, jsonb_build_object('status', p_status) || case when v_item.modo = 'POR KIT' then v_kits else '{}'::jsonb end); v_rea := v_rea + 1;
    else
      select max(i.empresa), max(i.unidade) into v_emp, v_uni from public.fat_itens i where i.cod_empresa = u.cod_empresa and i.cod_unidade = u.cod_unidade;
      if v_emp is null or v_uni is null then
        select max(s.empresa), max(s.unidade) into v_emp, v_uni from public.fat_uso s where s.cod_empresa = u.cod_empresa and s.cod_unidade = u.cod_unidade;
      end if;
      v_novos := v_novos || jsonb_build_array(jsonb_build_object(
        'cod_empresa', u.cod_empresa, 'cod_unidade', u.cod_unidade, 'empresa', v_emp, 'unidade', v_uni, 'contrato', p_contrato, 'projeto_omie', (ref -> 'projeto_omie'), 'status', p_status,
        'modo', (ref -> 'modo'), 'codigo_produto', (ref -> 'codigo_produto'), 'produto', (ref -> 'produto'), 'valor_fixo', (ref -> 'valor_fixo'), 'placa_fixo', (ref -> 'placa_fixo'),
        'fx1_qtd', (ref -> 'fx1_qtd'), 'fx1_valor', (ref -> 'fx1_valor'), 'fx2_qtd', (ref -> 'fx2_qtd'), 'fx2_valor', (ref -> 'fx2_valor'), 'fx3_qtd', (ref -> 'fx3_qtd'), 'fx3_valor', (ref -> 'fx3_valor'),
        'fx4_qtd', (ref -> 'fx4_qtd'), 'fx4_valor', (ref -> 'fx4_valor'), 'fx5_qtd', (ref -> 'fx5_qtd'), 'fx5_valor', (ref -> 'fx5_valor'), 'kit_valor', (ref -> 'kit_valor'), 'kit_qtd', coalesce(to_jsonb(u.kit_qtd), ref -> 'kit_qtd'),
        'soma_grupo', (ref -> 'soma_grupo'), 'faixa_modo', (ref -> 'faixa_modo'), 'faixa_por_unidade', coalesce(ref -> 'faixa_por_unidade', 'false'::jsonb), 'faixa1_por_placa', coalesce(ref -> 'faixa1_por_placa', 'false'::jsonb), 'desconto_pct', (ref -> 'desconto_pct'), 'desconto_inicio', (ref -> 'desconto_inicio'), 'desconto_fim', (ref -> 'desconto_fim')));
      v_cri := v_cri + 1;
    end if;
  end loop;
  if v_cri > 0 then perform public.fat_criar_itens(v_novos); end if;

  -- unidades fora da lista deixam de ter o serviço
  for v_item in
    select i.* from public.fat_itens i
     where i.contrato = p_contrato and i.codigo_produto is not distinct from p_codigo_produto and i.status in ('ATIVO', 'SUSPENSO')
       and not exists (select 1 from jsonb_to_recordset(p_unidades) as x(cod_empresa int, cod_unidade int) where x.cod_empresa = i.cod_empresa and x.cod_unidade = i.cod_unidade)
     order by i.id
  loop
    perform public.fat_atualizar_item(v_item.id, jsonb_build_object('status', 'INATIVO'));
    v_des := v_des + 1;
  end loop;
  return jsonb_build_object('criados', v_cri, 'reativados', v_rea, 'desativados', v_des, 'mantidos', v_man, 'alterados', v_alt);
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

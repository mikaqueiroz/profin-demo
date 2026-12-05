-- ProFin — atualização 0101 (faturamento: contrato Projeto 30- tem valor fixo e não precisa de validação). Para bancos que JÁ rodaram 0100. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0101 — Faturamento: contrato Projeto 30- tem valor fixo e não precisa de validação.
-- Só o contrato de Validação e o modo COLABORADOR têm o valor informado a cada ciclo (linha manual). Item de contrato Projeto 30- passa a ser calculado pelo próprio modo, com o valor fixo
-- cadastrado, e não gera mais “valor manual pendente”. Os itens do Projeto 30- que têm valor fixo e estavam em outro modo passam para VALOR FIXO.
-- Muda fat_calcular, fat_criar_itens (o cadastro novo de Projeto 30- passa a exigir o valor fixo) e esses itens. Pode ser rodado de novo sem erro.

update public.fat_itens i set modo = 'VALOR FIXO'
 where i.status = 'ATIVO' and lower(coalesce(i.projeto_omie, '')) like 'projeto 30%' and coalesce(i.valor_fixo, 0) > 0 and i.modo is distinct from 'VALOR FIXO' and not i.kit_contrato;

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
           (u.usada_para is not null and upper(u.usada_para) <> 'OPERACIONAL') as uso_nao_oper, u.usada_para as uso_tipo, (kc.situacao = 'Cancelado') as ct_cancelado, (kc.situacao = 'Suspenso') as ct_suspenso, (anc.contrato is not null and anc.meses_faturamento is not null and not (extract(month from v_comp)::int = any (anc.meses_faturamento))) as anual_fora,
           case when i.codigo_produto = 'SRV00028' then coalesce(ua.multas_placas, ua.placas)
                when i.codigo_produto in ('SRV00029', 'SRV00030', 'SRV00031') then coalesce(ua.multas_indicacoes, 0)
                else ua.placas end as ua_placas, h.status as h_status, h.valor_total as h_valor, (h.chave is not null) as tem_hist, v_uso_ant as uso_ant_existe,
           hp.status as hp_status, hp.valor_total as hp_valor,
           (pl.item_id is not null) as tem_linha_ant, pl.status as pl_status, pl.cobra as pl_cobra, pl.tipo_valor as pl_tipo, pl.valor_calc as pl_valor, pl.faixa as pl_faixa, pl.placas as pl_placas, pa.valor as pa_valor,
           kc.cobranca_inicio as ct_inicio, vc.resultado as val_res, vc.etapa as val_etapa,
           -- implantação (item pontual) cobra só no mês da data de faturamento; a mensalidade só depois do início da cobrança recorrente do contrato
           (i.status = 'ATIVO' and not i.kit_isento and coalesce(kc.situacao, '') <> 'Cancelado' and (kc.situacao is distinct from 'Suspenso' or coalesce(vc.resultado, '') in ('fatura', 'pendente')) and not (anc.contrato is not null and anc.meses_faturamento is not null and not (extract(month from v_comp)::int = any (anc.meses_faturamento))) and coalesce(vc.resultado, '') <> 'nao_fatura' and not (u.usada_para is not null and upper(u.usada_para) <> 'OPERACIONAL') and (i.inicio_cobranca is null or i.inicio_cobranca <= v_fim)
            and (case when i.pontual_em is not null then date_trunc('month', i.pontual_em)::date = v_comp else (kc.cobranca_inicio is null or kc.cobranca_inicio <= v_fim) end)) as cobra,
           i.modo as modo_calc,   -- vale SÓ o modo selecionado: os valores preenchidos nos outros campos são ignorados
           -- REGRA: a faixa do PLACA-FAIXA vale para a SOMA das placas das unidades do contrato no serviço (cobra uma vez); a exceção é faixa_por_unidade
           (i.contrato is not null and (i.soma_grupo
                 -- PLACA-FIXO: basta UM item do contrato e serviço marcado para somar; todos os itens ativos entram no grupo (as placas somadas × o valor por placa do item de referência)
                 or (i.modo = 'PLACA-FIXO' and i.status = 'ATIVO' and bool_or(i.soma_grupo and i.status = 'ATIVO') over (partition by i.contrato, i.codigo_produto, i.modo))
                 or (i.modo = 'PLACA-FAIXA' and not i.faixa_por_unidade))) as soma_ef
      from public.fat_itens i
      left join public.fat_uso u  on u.competencia = v_comp and u.cod_empresa = i.cod_empresa and u.cod_unidade = i.cod_unidade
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
              when lower(coalesce(c.projeto_omie, '')) like 'valida%' or c.modo = 'COLABORADOR' then 'manual'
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
                                    when c.status = 'ATIVO' and c.uso_nao_oper then 'Não cobra: unidade marcada como ' || c.uso_tipo || ' no Opslog'
                                    when c.status = 'ATIVO' and c.pontual_em is not null then 'Implantação: cobrança única em ' || to_char(c.pontual_em, 'MM/YYYY')
                                    when c.status = 'ATIVO' and greatest(c.ct_inicio, c.inicio_cobranca) > v_fim then 'Mensalidade começa em ' || to_char(greatest(c.ct_inicio, c.inicio_cobranca), 'DD/MM/YYYY')
                                    else 'Não cobra: status ' || coalesce(c.status, 'vazio') end)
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
    v_manual := r.modo = 'COLABORADOR' or coalesce(r.projeto_omie, '') ilike 'valida%';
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

notify pgrst, 'reload schema';

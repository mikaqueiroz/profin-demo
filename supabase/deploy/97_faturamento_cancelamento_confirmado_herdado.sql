-- ProFin — atualização 0097 (faturamento: suspenso confirmado como cancelado sai da conferência neste e nos próximos períodos). Para bancos que JÁ rodaram 0096. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0097 — Faturamento: contrato suspenso CONFIRMADO como cancelado sai da conferência neste e nos próximos períodos.
-- O “não irá faturar” de um contrato em cancelamento já fora das etapas de retenção (4ª etapa em diante: cancelamento/downsell confirmado…) passa a valer também nos meses seguintes, sozinho:
--   • fat_validacao_efetiva(mês) devolve a validação do mês ou, sem ela, o cancelamento confirmado mais recente (herdada);
--   • o cálculo (fat_calcular), a lista de validações, os suspensos a validar e o andamento usam a validação em vigor;
--   • o contrato não cobra, sai da conferência (progresso, painel) e conta como conferido; “Desfazer” reativa o contrato no mês (vai faturar) em vez de reaparecer o cancelamento antigo.
-- Retenção (pendente), “vai faturar” e “não fatura” sem cancelamento valem só no mês em que foram dados. Pode ser rodado de novo sem erro.

-- Validação em vigor no mês: a do próprio mês; sem ela, o CANCELAMENTO CONFIRMADO (não irá faturar com o contrato em cancelamento já fora das etapas de retenção) do mês anterior em diante
-- continua valendo até alguém desfazer ou validar de novo. Retenção (pendente), “vai faturar” e “não fatura” sem cancelamento valem só no mês em que foram dados.
create or replace function public.fat_validacao_efetiva(p_competencia date) returns table (
  competencia date, contrato text, decisao text, em_cancelamento boolean, etapa text, resultado text, nota text, por_nome text, em timestamptz, herdada boolean)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp)
  select v.competencia, v.contrato, v.decisao, v.em_cancelamento, v.etapa, v.resultado, v.nota, v.por_nome, v.em, false
    from public.fat_validacao_contrato v, c where v.competencia = c.comp
  union all
  select c.comp, x.contrato, x.decisao, x.em_cancelamento, x.etapa, x.resultado, x.nota, x.por_nome, x.em, true
    from c, (select distinct on (v.contrato) v.* from public.fat_validacao_contrato v, c c2 where v.competencia < c2.comp order by v.contrato, v.competencia desc) x
   where x.em_cancelamento and x.resultado = 'nao_fatura'
     and not exists (select 1 from public.fat_validacao_contrato n where n.competencia = c.comp and n.contrato = x.contrato)
$$;

drop function if exists public.fn_fat_validacoes(date);
create or replace function public.fn_fat_validacoes(p_competencia date) returns table (contrato text, decisao text, em_cancelamento boolean, etapa text, retencao boolean, resultado text, nota text, por_nome text, em timestamptz, herdada boolean)
language sql stable as $$
  select v.contrato, v.decisao, v.em_cancelamento, v.etapa, coalesce(e.retencao, false), v.resultado, v.nota, v.por_nome, v.em, v.herdada
    from public.fat_validacao_efetiva(p_competencia) v left join public.fat_cancelamento_etapas e on e.etapa = v.etapa
   order by v.contrato
$$;

create or replace function public.fn_fat_suspensos(p_competencia date) returns table (contrato text, cliente text, itens int, validado boolean, resultado text)
language sql stable as $$
  select k.numero, coalesce(cl.nome_fantasia, cl.razao_social), count(i.id)::int, (v.contrato is not null), v.resultado
    from public.contratos k
    join public.clientes cl on cl.cnpj = k.cnpj
    left join public.fat_itens i on i.contrato = k.numero and i.status in ('ATIVO', 'SUSPENSO')
    left join public.fat_validacao_efetiva(p_competencia) v on v.contrato = k.numero
   where k.situacao = 'Suspenso'
   group by k.numero, cl.nome_fantasia, cl.razao_social, v.contrato, v.resultado
  having count(i.id) > 0
   order by k.numero
$$;

-- Desfazer: apaga a validação do mês; se o cancelamento confirmado vinha de um mês anterior, grava neste mês “vai faturar” (reativado), senão ele voltaria sozinho
create or replace function public.fat_contrato_validar_limpar(p_competencia date, p_contrato text) returns void
language plpgsql security definer set search_path = public as $$
declare v_comp date := date_trunc('month', p_competencia)::date; v_nome text;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para validar o faturamento dos contratos.' using errcode = '42501'; end if;
  delete from public.fat_validacao_contrato where competencia = v_comp and contrato = p_contrato;
  if exists (select 1 from public.fat_validacao_efetiva(v_comp) e where e.contrato = p_contrato and e.herdada) then
    select coalesce(nome, email) into v_nome from public.profiles where id = auth.uid();
    insert into public.fat_validacao_contrato (competencia, contrato, decisao, em_cancelamento, etapa, resultado, nota, por, por_nome)
    values (v_comp, p_contrato, 'fatura', false, null, 'fatura', 'Cancelamento confirmado desfeito: o contrato voltou a faturar', auth.uid(), v_nome);
  end if;
end $$;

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
           (u.usada_para is not null and upper(u.usada_para) <> 'OPERACIONAL') as uso_nao_oper, u.usada_para as uso_tipo, (kc.situacao = 'Cancelado') as ct_cancelado, (anc.contrato is not null and anc.meses_faturamento is not null and not (extract(month from v_comp)::int = any (anc.meses_faturamento))) as anual_fora,
           case when i.codigo_produto = 'SRV00028' then coalesce(ua.multas_placas, ua.placas)
                when i.codigo_produto in ('SRV00029', 'SRV00030', 'SRV00031') then coalesce(ua.multas_indicacoes, 0)
                else ua.placas end as ua_placas, h.status as h_status, h.valor_total as h_valor, (h.chave is not null) as tem_hist, v_uso_ant as uso_ant_existe,
           hp.status as hp_status, hp.valor_total as hp_valor,
           (pl.item_id is not null) as tem_linha_ant, pl.status as pl_status, pl.cobra as pl_cobra, pl.tipo_valor as pl_tipo, pl.valor_calc as pl_valor, pl.faixa as pl_faixa, pl.placas as pl_placas, pa.valor as pa_valor,
           kc.cobranca_inicio as ct_inicio, vc.resultado as val_res, vc.etapa as val_etapa,
           -- implantação (item pontual) cobra só no mês da data de faturamento; a mensalidade só depois do início da cobrança recorrente do contrato
           (i.status = 'ATIVO' and not i.kit_isento and coalesce(kc.situacao, '') <> 'Cancelado' and not (anc.contrato is not null and anc.meses_faturamento is not null and not (extract(month from v_comp)::int = any (anc.meses_faturamento))) and coalesce(vc.resultado, '') <> 'nao_fatura' and not (u.usada_para is not null and upper(u.usada_para) <> 'OPERACIONAL') and (i.inicio_cobranca is null or i.inicio_cobranca <= v_fim)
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
              when lower(coalesce(c.projeto_omie, '')) like 'valida%' or lower(coalesce(c.projeto_omie, '')) like 'projeto 30%' or c.modo = 'COLABORADOR' then 'manual'
              else 'calculado' end,
         c.tem_uso, c.placas_calc, c.uso_colab,
         case when c.cobra and not c.seguidor then v.faixa end,
         case when not c.cobra or c.seguidor then 0
              when c.desconto_pct is not null and v_comp >= coalesce(date_trunc('month', c.desconto_inicio)::date, v_comp) and (c.desconto_fim is null or v_comp <= c.desconto_fim)
                then round(coalesce(v.valor, 0) * (1 - c.desconto_pct), 2)
              else coalesce(v.valor, 0) end,
         case when not c.cobra then (case when c.val_res = 'nao_fatura' then 'Não irá faturar neste mês' || case when c.val_etapa is not null then ': cancelamento na etapa “' || c.val_etapa || '”' else ': validado pelo financeiro' end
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

create or replace function public.fat_andamento_definir(p_competencia date, p_contrato text, p_etapa text, p_valor boolean, p_nota text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_comp date := date_trunc('month', p_competencia)::date; v_nome text; v_res text; v_etp text;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para registrar o andamento do faturamento.' using errcode = '42501'; end if;
  if p_etapa not in ('conferido', 'pre_nota', 'faturado') then raise exception 'Etapa inválida: use conferido, pre_nota ou faturado.'; end if;
  if p_etapa = 'faturado' and p_valor then   -- contrato em retenção fica pendente; contrato que não irá faturar não tem o que lançar
    select v.resultado, v.etapa into v_res, v_etp from public.fat_validacao_efetiva(v_comp) v where v.contrato = p_contrato;
    if v_res = 'pendente' then raise exception 'Faturamento pendente: o contrato está em retenção (etapa “%”). Só dá para marcar como lançado depois que o cancelamento for decidido.', v_etp; end if;
    if v_res = 'nao_fatura' then raise exception 'Este contrato não irá faturar neste mês (validado como “não irá faturar”).'; end if;
  end if;
  select coalesce(nome, email) into v_nome from public.profiles where id = auth.uid();
  insert into public.fat_andamento (competencia, contrato) values (v_comp, p_contrato) on conflict do nothing;
  update public.fat_andamento a set
    conferido        = case when p_etapa = 'conferido' then p_valor else a.conferido end,
    conferido_por    = case when p_etapa = 'conferido' then case when p_valor then v_nome end else a.conferido_por end,
    conferido_em     = case when p_etapa = 'conferido' then case when p_valor then now() end else a.conferido_em end,
    pre_nota_enviada = case when p_etapa = 'pre_nota' then p_valor else a.pre_nota_enviada end,
    pre_nota_por     = case when p_etapa = 'pre_nota' then case when p_valor then v_nome end else a.pre_nota_por end,
    pre_nota_em      = case when p_etapa = 'pre_nota' then case when p_valor then now() end else a.pre_nota_em end,
    faturado         = case when p_etapa = 'faturado' then p_valor else a.faturado end,
    faturado_por     = case when p_etapa = 'faturado' then case when p_valor then v_nome end else a.faturado_por end,
    faturado_em      = case when p_etapa = 'faturado' then case when p_valor then now() end else a.faturado_em end,
    nota             = case when p_nota is not null then nullif(trim(p_nota), '') else a.nota end
   where a.competencia = v_comp and a.contrato = p_contrato;
end $$;

notify pgrst, 'reload schema';

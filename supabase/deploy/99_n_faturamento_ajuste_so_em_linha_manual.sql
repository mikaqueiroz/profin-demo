-- ProFin — atualização 0112 (faturamento: ajuste antigo não sobrepõe o cálculo de linha calculada; corrige serviço com R$ 0,00 que não atualizava). Para bancos que JÁ rodaram 0111. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0112 — Faturamento: ajuste manual só vale em linha manual; linha calculada mostra sempre o cálculo.
-- Antes, qualquer valor guardado em “ajustes” (por exemplo, o R$ 0,00 digitado quando o contrato Projeto 30-, o COLABORADOR ou o Validação ainda eram de valor manual) passava por cima
-- do cálculo da linha mesmo depois de o contrato virar calculado: o serviço aparecia com R$ 0,00 e “não atualizava” ao recalcular. Agora a linha calculada ignora ajuste antigo
-- (o valor do ajuste continua guardado e segue valendo nas linhas de Validação, que são manuais) e a comparação com o mês anterior usa o mesmo critério.
-- Muda a visão vw_fat_linhas e fat_calcular. Pode ser rodado de novo sem erro.

-- o ajuste só vale em linha manual (Validação); em linha calculada ele sobrepunha o cálculo em silêncio
create or replace view public.vw_fat_linhas with (security_invoker = true) as
with x as (
  select l.*, a.valor as ajuste_valor, a.motivo as ajuste_motivo,
         case when l.tipo_valor = 'manual' then a.valor when l.tipo_valor = 'sem_cobranca' then 0 else l.valor_calc end as vf,
         (l.tipo_valor = 'manual' and a.valor is null) as pend
    from public.fat_linhas l
    left join public.fat_ajustes a on a.competencia = l.competencia and a.item_id = l.item_id
)
select x.*, x.vf as valor_final, x.pend as pendente_manual,
       case
         when x.tipo_valor = 'manual' then null
         when not x.cobra and coalesce(x.status_ant, '') <> 'ATIVO' then null
         when x.cobra and x.hist_ant and coalesce(x.status_ant, '') <> 'ATIVO' and coalesce(x.vf, 0) > 0 then 'novo'
         when coalesce(x.status_ant, '') = 'ATIVO' and not x.cobra then 'removido'
         when coalesce(x.status_ant, '') = 'ATIVO' and coalesce(x.vf, 0) = 0 and coalesce(x.valor_ant, 0) > 0 then 'removido'
         when x.cobra and nullif(trim(coalesce(x.faixa, '')), '') is not null and nullif(trim(coalesce(x.faixa_ant, '')), '') is not null and x.faixa <> x.faixa_ant then 'faixa'
         when x.cobra and abs(coalesce(x.vf, 0) - coalesce(x.valor_ant, 0)) > 0.01 and x.valor_ant is not null then 'valor'
       end as alteracao,
       (x.placas is distinct from x.placas_ant) as placas_mudou
  from x;;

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
           case when i.codigo_produto = 'SRV00003' then coalesce(u.colaboradores, 0)   -- Controle de Jornada: a base é sempre a quantidade de colaboradores do consolidado
                when i.codigo_produto = 'SRV00028' then coalesce(u.multas_placas, u.placas)
                when i.codigo_produto in ('SRV00029', 'SRV00030', 'SRV00031') then coalesce(u.multas_indicacoes, 0)
                else u.placas end as uso_placas, u.colaboradores as uso_colab, (u.cod_unidade is not null) as tem_uso,
           (u.usada_para is not null and upper(u.usada_para) <> 'OPERACIONAL') as uso_nao_oper, u.usada_para as uso_tipo, (kc.situacao = 'Cancelado') as ct_cancelado, (kc.situacao = 'Suspenso') as ct_suspenso, (anc.contrato is not null and anc.meses_faturamento is not null and not (extract(month from v_comp)::int = any (anc.meses_faturamento))) as anual_fora,
           case when i.codigo_produto = 'SRV00003' then coalesce(ua.colaboradores, 0)
                when i.codigo_produto = 'SRV00028' then coalesce(ua.multas_placas, ua.placas)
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

notify pgrst, 'reload schema';

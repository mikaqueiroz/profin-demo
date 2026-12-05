-- ProFin — atualização 0068 (CORREÇÃO: “record ref has no field faixa_por_unidade” em Unidades do serviço; reaplica a 0065 e corrige a função). Para bancos que JÁ rodaram 0067. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor. Só SQL: não precisa publicar o site de novo.

-- ProFin 0068 — Correção: “record ref has no field faixa_por_unidade” ao salvar as unidades de um serviço do contrato.
--  • fat_servico_unidades_definir deixa de usar o tipo-linha da tabela (que quebrava quando a coluna faixa_por_unidade não existia na sessão/no banco) e lê o serviço de referência como jsonb.
--  • Reaplica a 0065 (somar as placas é a regra; faixa_por_unidade é a exceção), que é repetível: se a coluna não existir ela é criada (e as exceções marcadas); se já existir, nada muda.
-- Pode ser rodado de novo sem erro.

-- ── 0065 (repetível) ───────────────────────────────────────────────────────
do $$
begin
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'fat_itens' and column_name = 'faixa_por_unidade') then
    alter table public.fat_itens add column faixa_por_unidade boolean not null default false;
    update public.fat_itens i set faixa_por_unidade = true
      from (select contrato, codigo_produto from public.fat_itens
             where status = 'ATIVO' and modo = 'PLACA-FAIXA' and contrato is not null and (fx1_valor is not null or coalesce(placa_fixo, 0) > 0)
             group by contrato, codigo_produto
            having count(distinct concat_ws('|', fx1_qtd, fx1_valor, fx2_qtd, fx2_valor, fx3_qtd, fx3_valor, fx4_qtd, fx4_valor, fx5_qtd, fx5_valor, placa_fixo)) > 1) g
     where i.contrato = g.contrato and i.codigo_produto is not distinct from g.codigo_produto and i.modo = 'PLACA-FAIXA' and i.status in ('ATIVO', 'SUSPENSO');
    update public.fat_itens set faixa_por_unidade = true where modo = 'PLACA-FAIXA' and status in ('ATIVO', 'SUSPENSO') and observacao ~* 'separad';
  end if;
end $$;

-- Calcula o faturamento (igual ao 0056, com a soma das placas como regra)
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
                                          c.kit_valor, c.kit_qtd, c.placas_calc, c.faixa_modo) v
    cross join lateral public.fat_preco(c.modo_calc, c.valor_fixo, c.placa_fixo, c.fx1_qtd, c.fx1_valor, c.fx2_qtd, c.fx2_valor, c.fx3_qtd, c.fx3_valor, c.fx4_qtd, c.fx4_valor, c.fx5_qtd, c.fx5_valor,
                                          c.kit_valor, c.kit_qtd, c.placas_ant_calc, c.faixa_modo) va;
  get diagnostics v_n = row_count;
  return jsonb_build_object('competencia', v_comp, 'linhas', v_n, 'uso_anterior', v_uso_ant);
end $$;

-- Edição do cadastro: aceita faixa_por_unidade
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

-- Histórico: a troca para “por unidade” é registrada
create or replace function public.fat_itens_historico_trg() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  campos text[] := array['status', 'modo', 'projeto_omie', 'contrato', 'codigo_produto', 'produto', 'inicio_cobranca', 'valor_fixo', 'placa_fixo',
    'fx1_qtd', 'fx1_valor', 'fx2_qtd', 'fx2_valor', 'fx3_qtd', 'fx3_valor', 'fx4_qtd', 'fx4_valor', 'fx5_qtd', 'fx5_valor', 'kit_valor', 'kit_qtd',
    'soma_grupo', 'faixa_modo', 'faixa_por_unidade', 'desconto_pct', 'desconto_inicio', 'desconto_fim', 'cancelamento_data', 'cancelamento_motivo'];
  n jsonb := to_jsonb(new); o jsonb; m jsonb; v_origem text; v_nome text;
begin
  if tg_op = 'INSERT' then
    if new.origem <> 'profin' then return null; end if;   -- a carga da planilha não gera histórico; só o que entra pelo ProFin
    select p.nome into v_nome from public.profiles p where p.id = auth.uid();
    select coalesce(jsonb_object_agg(k, jsonb_build_object('de', null, 'para', n -> k)), '{}'::jsonb) into m
      from unnest(campos) k where n -> k is not null and n -> k <> 'null'::jsonb and not (k = 'soma_grupo' and (n -> k) = 'false'::jsonb) and not (k = 'faixa_modo' and (n -> k) = '"SUBSTITUI"'::jsonb) and not (k = 'faixa_por_unidade' and (n -> k) = 'false'::jsonb);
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

-- Cadastro de serviço novo: aceita faixa_por_unidade e não exige preço da unidade que entra numa faixa já cadastrada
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
           kit_valor, kit_qtd, soma_grupo, faixa_modo, faixa_por_unidade, desconto_pct, desconto_inicio, desconto_fim, observacao, origem, editado_em, editado_por)
    values (v_prefixo || '|' || v_n, r.projeto_omie, r.contrato, r.cod_empresa, r.empresa, r.cod_unidade, r.unidade, r.status, r.pre_nota, r.boleto, coalesce(r.em_cobranca, r.status = 'ATIVO'), r.inicio_cobranca, r.data_contrato, r.pipedrive,
           r.modo, r.codigo_produto, nullif(trim(coalesce(r.produto, '')), ''), r.valor_fixo, r.placa_fixo, r.fx1_qtd, r.fx1_valor, r.fx2_qtd, r.fx2_valor, r.fx3_qtd, r.fx3_valor, r.fx4_qtd, r.fx4_valor, r.fx5_qtd, r.fx5_valor,
           r.kit_valor, r.kit_qtd, coalesce(r.soma_grupo, false), coalesce(nullif(upper(trim(coalesce(r.faixa_modo, ''))), ''), 'SUBSTITUI'), coalesce(r.faixa_por_unidade, false), r.desconto_pct, r.desconto_inicio, r.desconto_fim, nullif(trim(coalesce(r.observacao, '')), ''), 'profin', now(), auth.uid())
    returning id into v_id;
    v_ids := v_ids || v_id;
  end loop;
  return jsonb_build_object('criados', coalesce(array_length(v_ids, 1), 0), 'ids', to_jsonb(v_ids));
end $$;

-- Edição do serviço do contrato: com a regra, o preço da faixa fica num item só
create or replace function public.fat_atualizar_servico_contrato(p_contrato text, p_codigo_produto text, p_campos jsonb, p_soma_placas boolean default null, p_status text[] default array['ATIVO']) returns int
language plpgsql security definer set search_path = public as $$
declare
  v_precos text[] := array['valor_fixo', 'placa_fixo', 'kit_valor', 'kit_qtd', 'fx1_qtd', 'fx1_valor', 'fx2_qtd', 'fx2_valor', 'fx3_qtd', 'fx3_valor', 'fx4_qtd', 'fx4_valor', 'fx5_qtd', 'fx5_valor'];
  v_ids bigint[]; v_ref bigint; v_preco jsonb; v_outros jsonb; v_limpos jsonb; v_soma boolean; v_id bigint; v_n int := 0;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para corrigir o cadastro do faturamento.' using errcode = '42501'; end if;
  select array_agg(i.id order by i.id) into v_ids from public.fat_itens i
   where i.contrato = p_contrato and i.codigo_produto is not distinct from p_codigo_produto and (p_status is null or i.status = any (p_status));
  if v_ids is null then raise exception 'Nenhum item do contrato % e serviço % com esse status.', p_contrato, coalesce(p_codigo_produto, '(sem código)'); end if;
  p_campos := coalesce(p_campos, '{}'::jsonb);
  select coalesce(jsonb_object_agg(t.k, t.v), '{}'::jsonb) into v_preco from jsonb_each(p_campos) t(k, v) where t.k = any (v_precos);
  v_outros := p_campos - v_precos;
  v_soma := coalesce(p_soma_placas, (select coalesce(bool_or(soma_grupo or (modo = 'PLACA-FAIXA' and not faixa_por_unidade)), false) from public.fat_itens where id = any (v_ids)));
  if p_soma_placas is null and p_campos ? 'faixa_por_unidade' then   -- exceção ligada: cada unidade com o seu preço; desligada (regra): o preço fica num item só
    v_soma := not coalesce((p_campos ->> 'faixa_por_unidade')::boolean, false) and coalesce(nullif(p_campos ->> 'modo', ''), (select modo from public.fat_itens where id = v_ids[1])) = 'PLACA-FAIXA';
  end if;
  if p_soma_placas is not null then v_outros := v_outros || jsonb_build_object('soma_grupo', p_soma_placas); end if;
  select id into v_ref from public.fat_itens where id = any (v_ids)
   order by (fx1_valor is null and valor_fixo is null and placa_fixo is null and kit_valor is null), id limit 1;
  select coalesce(jsonb_object_agg(k, 'null'::jsonb), '{}'::jsonb) into v_limpos from jsonb_object_keys(v_preco) k;
  foreach v_id in array v_ids loop
    perform public.fat_atualizar_item(v_id, v_outros || case when v_preco = '{}'::jsonb then '{}'::jsonb when v_soma and v_id <> v_ref then v_limpos else v_preco end);
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- Exceções do cadastro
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
     where i.status = 'ATIVO' and not i.revisado and i.observacao ~* '(desconto|isen[cç]|cortesia|gratuit)' and i.desconto_pct is null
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

revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;
revoke execute on function public.fat_itens_historico_trg() from authenticated;
revoke execute on function public.fat_itens_contrato_padrao_trg() from authenticated;
revoke execute on function public.casos_titulos_trg() from authenticated;


-- ── 0066 corrigida ─────────────────────────────────────────────────────────
create or replace function public.fat_servico_unidades_definir(p_contrato text, p_codigo_produto text, p_unidades jsonb, p_status text default 'ATIVO') returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  ref jsonb; u record; v_item public.fat_itens; v_cri int := 0; v_rea int := 0; v_des int := 0; v_man int := 0; v_emp text; v_uni text; v_novos jsonb := '[]'::jsonb;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para corrigir o cadastro do faturamento.' using errcode = '42501'; end if;
  if p_status not in ('ATIVO', 'SUSPENSO') then raise exception 'Status inválido: use ATIVO ou SUSPENSO.'; end if;
  if p_unidades is null or jsonb_typeof(p_unidades) <> 'array' then raise exception 'Informe as unidades do serviço.'; end if;
  select to_jsonb(i) into ref from public.fat_itens i
   where i.contrato = p_contrato and i.codigo_produto is not distinct from p_codigo_produto and i.status in ('ATIVO', 'SUSPENSO')
   order by (i.status <> 'ATIVO'), (i.fx1_valor is null and i.valor_fixo is null and i.placa_fixo is null and i.kit_valor is null), i.id limit 1;
  if not found then raise exception 'O serviço % não existe no contrato %: adicione o serviço ao contrato primeiro.', coalesce(p_codigo_produto, '(sem código)'), p_contrato; end if;

  for u in select distinct x.cod_empresa, x.cod_unidade from jsonb_to_recordset(p_unidades) as x(cod_empresa int, cod_unidade int) where x.cod_empresa is not null and x.cod_unidade is not null loop
    select i.* into v_item from public.fat_itens i
     where i.contrato = p_contrato and i.codigo_produto is not distinct from p_codigo_produto and i.cod_empresa = u.cod_empresa and i.cod_unidade = u.cod_unidade
     order by (i.status in ('ATIVO', 'SUSPENSO')) desc, i.id desc limit 1;
    if found and v_item.status in ('ATIVO', 'SUSPENSO') then v_man := v_man + 1;
    elsif found then perform public.fat_atualizar_item(v_item.id, jsonb_build_object('status', p_status)); v_rea := v_rea + 1;
    else
      select max(i.empresa), max(i.unidade) into v_emp, v_uni from public.fat_itens i where i.cod_empresa = u.cod_empresa and i.cod_unidade = u.cod_unidade;
      if v_emp is null or v_uni is null then
        select max(s.empresa), max(s.unidade) into v_emp, v_uni from public.fat_uso s where s.cod_empresa = u.cod_empresa and s.cod_unidade = u.cod_unidade;
      end if;
      v_novos := v_novos || jsonb_build_array(jsonb_build_object(
        'cod_empresa', u.cod_empresa, 'cod_unidade', u.cod_unidade, 'empresa', v_emp, 'unidade', v_uni, 'contrato', p_contrato, 'projeto_omie', (ref -> 'projeto_omie'), 'status', p_status,
        'modo', (ref -> 'modo'), 'codigo_produto', (ref -> 'codigo_produto'), 'produto', (ref -> 'produto'), 'valor_fixo', (ref -> 'valor_fixo'), 'placa_fixo', (ref -> 'placa_fixo'),
        'fx1_qtd', (ref -> 'fx1_qtd'), 'fx1_valor', (ref -> 'fx1_valor'), 'fx2_qtd', (ref -> 'fx2_qtd'), 'fx2_valor', (ref -> 'fx2_valor'), 'fx3_qtd', (ref -> 'fx3_qtd'), 'fx3_valor', (ref -> 'fx3_valor'),
        'fx4_qtd', (ref -> 'fx4_qtd'), 'fx4_valor', (ref -> 'fx4_valor'), 'fx5_qtd', (ref -> 'fx5_qtd'), 'fx5_valor', (ref -> 'fx5_valor'), 'kit_valor', (ref -> 'kit_valor'), 'kit_qtd', (ref -> 'kit_qtd'),
        'soma_grupo', (ref -> 'soma_grupo'), 'faixa_modo', (ref -> 'faixa_modo'), 'faixa_por_unidade', coalesce(ref -> 'faixa_por_unidade', 'false'::jsonb), 'desconto_pct', (ref -> 'desconto_pct'), 'desconto_inicio', (ref -> 'desconto_inicio'), 'desconto_fim', (ref -> 'desconto_fim')));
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
  return jsonb_build_object('criados', v_cri, 'reativados', v_rea, 'desativados', v_des, 'mantidos', v_man);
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
revoke execute on function public.casos_titulos_trg() from authenticated;
do $$ begin revoke execute on function public.fat_itens_projeto_contrato_trg() from authenticated; exception when undefined_function then null; end $$;

notify pgrst, 'reload schema';

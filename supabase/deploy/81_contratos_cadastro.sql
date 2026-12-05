-- ProFin — atualização 0081 (contratos e serviços: cadastro do contrato sem unidades, lista de todos os contratos e ficha completa). Para bancos que JÁ rodaram 0080. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0081 — Contratos e serviços: cadastro do contrato SEM unidades, lista de todos os contratos e ficha completa.
-- O contrato nasce com os dados do Omie (código = nº do contrato, nome, CNPJ, vigência, status, projeto), a renovação (índice, tipo), os descontos e os serviços com os valores
-- de cobrança. As unidades e as empresas do Opslog entram depois, pela conciliação do consolidado (Cálculo de faturamento → Vincular unidades).
--   contrato_servicos                   serviços e valores do contrato ainda sem unidade (modelo); os kits ficam nas linhas de kit do contrato (0074)
--   contrato_cadastrar(json)            cria cliente (se novo), contrato, perfil de renovação, projeto, serviços e kits
--   contrato_atualizar(numero, json)    altera situação, vigência, valor, observações, projeto e renovação
--   contrato_servico_salvar / _remover  inclui, altera e retira serviços do modelo do contrato
--   fat_contrato_aplicar_servicos       cria os itens do cadastro nas unidades já vinculadas ao contrato, a partir do modelo (uma vez por unidade e serviço)
--   fn_contratos_lista()                todos os contratos (ativos, suspensos, cancelados) com sinais de divergência baratos
--   fn_contrato_ficha(numero)           tudo do contrato ligado ao nº do Omie, ao CNPJ e aos códigos de empresa
--   fn_contrato_apontamentos(numero)    exceções do cadastro e alertas de vínculo do contrato no último mês calculado (mais pesada: carregada à parte)
--   implantação (valor + data de faturamento) e início da cobrança recorrente: entram no fat_calcular (item pontual do contrato; mensalidade só depois do início)
--   fidelidade do cliente: contratos.fidelidade_meses (0 = sem fidelidade) e fidelidade_inicio (padrão: a vigência inicial)
-- Pode ser rodado de novo sem erro.

alter table public.contratos add column if not exists fidelidade_meses int check (fidelidade_meses is null or fidelidade_meses between 0 and 120);
alter table public.contratos add column if not exists fidelidade_inicio date;

-- IMPLANTAÇÃO e INÍCIO DA MENSALIDADE (cadastro do contrato): entram no cálculo do faturamento.
--   contratos.implantacao_valor / implantacao_faturar_em  cobrança única, no mês da data de faturamento (item pontual do contrato: fat_itens.pontual_em)
--   contratos.cobranca_inicio                             as mensalidades (todos os itens do contrato) só cobram a partir dessa data
alter table public.contratos add column if not exists implantacao_valor numeric(14, 2) check (implantacao_valor is null or implantacao_valor >= 0);
alter table public.contratos add column if not exists implantacao_faturar_em date;
alter table public.contratos add column if not exists cobranca_inicio date;
alter table public.fat_itens add column if not exists pontual_em date;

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
           kc.cobranca_inicio as ct_inicio,
           -- implantação (item pontual) cobra só no mês da data de faturamento; a mensalidade só depois do início da cobrança recorrente do contrato
           (i.status = 'ATIVO' and not i.kit_isento and (i.inicio_cobranca is null or i.inicio_cobranca <= v_fim)
            and (case when i.pontual_em is not null then date_trunc('month', i.pontual_em)::date = v_comp else (kc.cobranca_inicio is null or kc.cobranca_inicio <= v_fim) end)) as cobra,
           case when i.modo = 'PLACA-FAIXA' and i.fx1_valor is null and coalesce(i.placa_fixo, 0) > 0 then 'PLACA-FIXO'
                -- o inverso: modo PLACA-FIXO sem valor por placa mas com as faixas preenchidas é faixa (erro de modo no cadastro): entra na soma de placas do serviço
                when (i.modo = 'PLACA-FIXO' and coalesce(i.placa_fixo, 0) = 0 and i.fx1_valor is not null) then 'PLACA-FAIXA' else i.modo end as modo_calc,
           -- REGRA: a faixa do PLACA-FAIXA vale para a SOMA das placas das unidades do contrato no serviço (cobra uma vez); a exceção é faixa_por_unidade
           (i.contrato is not null and (i.soma_grupo
                 -- PLACA-FIXO: basta UM item do contrato e serviço marcado para somar; todos os itens ativos entram no grupo (as placas somadas × o valor por placa do item de referência)
                 or (i.modo = 'PLACA-FIXO' and i.status = 'ATIVO' and bool_or(i.soma_grupo and i.status = 'ATIVO') over (partition by i.contrato, i.codigo_produto, i.modo))
                 or ((i.modo = 'PLACA-FAIXA' or (i.modo = 'PLACA-FIXO' and coalesce(i.placa_fixo, 0) = 0 and i.fx1_valor is not null)) and not (i.fx1_valor is null and coalesce(i.placa_fixo, 0) > 0) and not i.faixa_por_unidade))) as soma_ef
      from public.fat_itens i
      left join public.fat_uso u  on u.competencia = v_comp and u.cod_empresa = i.cod_empresa and u.cod_unidade = i.cod_unidade
      left join public.fat_uso ua on ua.competencia = v_ant and ua.cod_empresa = i.cod_empresa and ua.cod_unidade = i.cod_unidade
      left join public.fat_hist h  on h.competencia = v_ant  and h.origem = 'planilha' and h.chave = i.chave
      left join public.fat_hist hp on hp.competencia = v_comp and hp.origem = 'planilha' and hp.chave = i.chave
      left join public.fat_linhas pl on pl.competencia = v_ant and pl.item_id = i.id
      left join public.fat_ajustes pa on pa.competencia = v_ant and pa.item_id = i.id
      left join public.contratos kc on kc.numero = i.contrato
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
         case when not c.cobra then (case when c.kit_isento and c.status = 'ATIVO' then trim_scale(coalesce(c.kit_qtd, 0))::text || ' kit(s) isento(s): não cobrados'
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

-- a implantação (item pontual) não conta como serviço nos totais do cálculo
create or replace function public.fn_fat_contrato_totais(p_competencia date) returns table (
  contrato text, unidades int, placas int, servicos int, itens_ativos int, itens_total int, itens_suspensos int, unidades_suspensas int, multas_placas int, multas_indicacoes int)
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
             where i.status = 'ATIVO' and i.contrato is not null and i.cod_unidade is not null and i.codigo_produto in ('SRV00028', 'SRV00029', 'SRV00030', 'SRV00031')
             group by i.contrato, i.cod_empresa, i.cod_unidade) x
     group by x.contrato),
  ct as (select i.contrato from public.fat_itens i where i.contrato is not null union select l.contrato from public.fat_unidade_contrato l)
  select ct.contrato, coalesce(up.unidades, 0), coalesce(up.placas, 0), coalesce(it.servicos, 0), coalesce(it.itens_ativos, 0), coalesce(it.itens_total, 0), coalesce(it.itens_suspensos, 0), coalesce(us_.unidades_suspensas, 0), mu.multas_placas, mu.multas_indicacoes
    from ct left join it on it.contrato = ct.contrato left join up on up.contrato = ct.contrato left join us_ on us_.contrato = ct.contrato left join mu on mu.contrato = ct.contrato
   order by ct.contrato
$$;

-- mantém o item da implantação do contrato (sem unidade) de acordo com o valor e a data do contrato
create or replace function public._contrato_implantacao_sync(p_contrato text) returns void
language plpgsql security definer set search_path = public as $$
declare k public.contratos; v_id bigint; v_proj text; v_emp text;
begin
  select * into k from public.contratos where numero = p_contrato;
  select id into v_id from public.fat_itens where chave = 'IMPL|' || p_contrato;
  if coalesce(k.implantacao_valor, 0) > 0 and k.implantacao_faturar_em is not null then
    select projeto_omie into v_proj from public.fat_contrato_projeto where contrato = p_contrato;
    select coalesce(cl.nome_fantasia, cl.razao_social) into v_emp from public.clientes cl where cl.cnpj = k.cnpj;
    if v_id is null then
      insert into public.fat_itens (chave, projeto_omie, contrato, cod_empresa, empresa, cod_unidade, unidade, status, modo, codigo_produto, produto, valor_fixo, pontual_em, origem, editado_em, editado_por)
      values ('IMPL|' || p_contrato, v_proj, p_contrato, null, v_emp, null, 'Implantação do contrato', 'ATIVO', 'VALOR FIXO', 'IMPLANTACAO', 'Implantação', k.implantacao_valor, k.implantacao_faturar_em, 'profin', now(), auth.uid());
    else
      update public.fat_itens set valor_fixo = k.implantacao_valor, pontual_em = k.implantacao_faturar_em, status = 'ATIVO', projeto_omie = coalesce(v_proj, projeto_omie), editado_em = now(), editado_por = auth.uid() where id = v_id;
    end if;
  elsif v_id is not null then
    update public.fat_itens set status = 'INATIVO', editado_em = now(), editado_por = auth.uid() where id = v_id and status <> 'INATIVO';
  end if;
end $$;

create table if not exists public.contrato_servicos (
  id                bigint generated always as identity primary key,
  contrato          text not null references public.contratos (numero) on delete cascade,
  codigo_produto    text not null,
  produto           text,
  modo              text not null check (modo in ('PLACA-FAIXA', 'PLACA-FIXO', 'VALOR FIXO', 'COLABORADOR', 'SEM COBRANÇA')),
  valor_fixo        numeric, placa_fixo numeric,
  fx1_qtd numeric, fx1_valor numeric, fx2_qtd numeric, fx2_valor numeric, fx3_qtd numeric, fx3_valor numeric, fx4_qtd numeric, fx4_valor numeric, fx5_qtd numeric, fx5_valor numeric,
  faixa_modo        text not null default 'SUBSTITUI' check (faixa_modo in ('SUBSTITUI', 'ADICIONAL')),
  faixa1_por_placa  boolean not null default false,
  faixa_por_unidade boolean not null default false,
  desconto_pct      numeric(5, 4) check (desconto_pct is null or (desconto_pct >= 0 and desconto_pct <= 1)),
  desconto_inicio   date, desconto_fim date,
  observacao        text,
  criado_em         timestamptz not null default now(),
  criado_por        uuid,
  unique (contrato, codigo_produto)
);
alter table public.contrato_servicos enable row level security;
drop policy if exists contrato_servicos_select on public.contrato_servicos;
create policy contrato_servicos_select on public.contrato_servicos for select to authenticated using ((select public.is_member()));

-- valida e grava um serviço do modelo; kits vão para as linhas de kit do contrato
create or replace function public._contrato_servico_gravar(p_contrato text, s jsonb, p_dpct numeric, p_dini date, p_dfim date) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_cod text := upper(nullif(trim(coalesce(s ->> 'codigo_produto', '')), '')); v_modo text := upper(nullif(trim(coalesce(s ->> 'modo', '')), ''));
  n numeric := nullif(s ->> 'fx1_valor', '')::numeric; v_pf numeric := nullif(s ->> 'placa_fixo', '')::numeric; v_vf numeric := nullif(s ->> 'valor_fixo', '')::numeric;
begin
  if v_modo is null then raise exception 'Escolha o modo de cobrança de cada serviço.'; end if;
  if v_cod is null and v_modo <> 'SEM COBRANÇA' then raise exception 'Informe o código do serviço (SRV) de cada serviço.'; end if;
  v_cod := coalesce(v_cod, 'SEM-SRV');
  if v_modo = 'POR KIT' then
    if s -> 'kits' is null or jsonb_typeof(s -> 'kits') <> 'array' or jsonb_array_length(s -> 'kits') = 0 then raise exception 'Informe o valor e a quantidade de kits do serviço %.', v_cod; end if;
    perform public.fat_kits_contrato_definir(p_contrato, v_cod, nullif(trim(coalesce(s ->> 'produto', '')), ''), s -> 'kits');
    return;
  end if;
  if v_modo = 'VALOR FIXO' and coalesce(v_vf, 0) <= 0 then raise exception 'Informe o valor fixo do serviço %.', v_cod; end if;
  if v_modo = 'PLACA-FIXO' and coalesce(v_pf, 0) <= 0 then raise exception 'Informe o valor por placa do serviço %.', v_cod; end if;
  if v_modo = 'PLACA-FAIXA' and (nullif(s ->> 'fx1_qtd', '') is null or n is null) then raise exception 'Informe as faixas de cobrança (piso e valor por placa) do serviço %.', v_cod; end if;
  insert into public.contrato_servicos (contrato, codigo_produto, produto, modo, valor_fixo, placa_fixo, fx1_qtd, fx1_valor, fx2_qtd, fx2_valor, fx3_qtd, fx3_valor, fx4_qtd, fx4_valor, fx5_qtd, fx5_valor,
         faixa_modo, faixa1_por_placa, faixa_por_unidade, desconto_pct, desconto_inicio, desconto_fim, observacao, criado_por)
  values (p_contrato, v_cod, nullif(trim(coalesce(s ->> 'produto', '')), ''), v_modo, v_vf, v_pf,
          nullif(s ->> 'fx1_qtd', '')::numeric, n, nullif(s ->> 'fx2_qtd', '')::numeric, nullif(s ->> 'fx2_valor', '')::numeric, nullif(s ->> 'fx3_qtd', '')::numeric, nullif(s ->> 'fx3_valor', '')::numeric,
          nullif(s ->> 'fx4_qtd', '')::numeric, nullif(s ->> 'fx4_valor', '')::numeric, nullif(s ->> 'fx5_qtd', '')::numeric, nullif(s ->> 'fx5_valor', '')::numeric,
          case when upper(coalesce(s ->> 'faixa_modo', '')) = 'ADICIONAL' then 'ADICIONAL' else 'SUBSTITUI' end, coalesce((s ->> 'faixa1_por_placa')::boolean, false), coalesce((s ->> 'faixa_por_unidade')::boolean, false),
          coalesce(nullif(s ->> 'desconto_pct', '')::numeric, p_dpct), coalesce(nullif(s ->> 'desconto_inicio', '')::date, p_dini), coalesce(nullif(s ->> 'desconto_fim', '')::date, p_dfim),
          nullif(trim(coalesce(s ->> 'observacao', '')), ''), auth.uid())
  on conflict (contrato, codigo_produto) do update set produto = excluded.produto, modo = excluded.modo, valor_fixo = excluded.valor_fixo, placa_fixo = excluded.placa_fixo,
    fx1_qtd = excluded.fx1_qtd, fx1_valor = excluded.fx1_valor, fx2_qtd = excluded.fx2_qtd, fx2_valor = excluded.fx2_valor, fx3_qtd = excluded.fx3_qtd, fx3_valor = excluded.fx3_valor,
    fx4_qtd = excluded.fx4_qtd, fx4_valor = excluded.fx4_valor, fx5_qtd = excluded.fx5_qtd, fx5_valor = excluded.fx5_valor, faixa_modo = excluded.faixa_modo, faixa1_por_placa = excluded.faixa1_por_placa,
    faixa_por_unidade = excluded.faixa_por_unidade, desconto_pct = excluded.desconto_pct, desconto_inicio = excluded.desconto_inicio, desconto_fim = excluded.desconto_fim, observacao = excluded.observacao;
end $$;

create or replace function public.contrato_cadastrar(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_num text := nullif(trim(coalesce(p ->> 'numero', '')), ''); v_nome text := nullif(trim(coalesce(p ->> 'nome', '')), ''); v_cnpj text := regexp_replace(coalesce(p ->> 'cnpj', ''), '\D', '', 'g');
  v_sit text := coalesce(nullif(trim(coalesce(p ->> 'situacao', '')), ''), 'Ativo'); v_ini date := nullif(p ->> 'vigencia_inicial', '')::date; v_fim date := nullif(p ->> 'vigencia_final', '')::date;
  v_proj text := nullif(trim(coalesce(p ->> 'projeto_omie', '')), ''); v_ind text := nullif(trim(coalesce(p ->> 'indice', '')), ''); v_mod text := nullif(trim(coalesce(p ->> 'modelo_renovacao', '')), '');
  v_dpct numeric := nullif(p ->> 'desconto_pct', '')::numeric; v_dini date := nullif(p ->> 'desconto_inicio', '')::date; v_dfim date := nullif(p ->> 'desconto_fim', '')::date;
  v_fid int := nullif(p ->> 'fidelidade_meses', '')::int; v_fini date := nullif(p ->> 'fidelidade_inicio', '')::date;
  v_impv numeric := nullif(p ->> 'implantacao_valor', '')::numeric; v_impd date := nullif(p ->> 'implantacao_faturar_em', '')::date; v_cini date := nullif(p ->> 'cobranca_inicio', '')::date;
  s jsonb; v_n int := 0;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para cadastrar contratos.' using errcode = '42501'; end if;
  if v_num is null then raise exception 'Informe o código do Omie (nº do contrato).'; end if;
  if v_nome is null then raise exception 'Informe o nome do cliente.'; end if;
  if v_cnpj !~ '^\d{11}(\d{3})?$' then raise exception 'Informe o CNPJ (14 dígitos) ou CPF (11 dígitos) do cliente: é por ele que o contrato se liga ao cliente.'; end if;
  if v_sit not in ('Ativo', 'Suspenso', 'Cancelado') then raise exception 'Status inválido: use Ativo, Suspenso ou Cancelado.'; end if;
  if v_ini is null or v_fim is null then raise exception 'Informe a vigência inicial e a final.'; end if;
  if v_fim < v_ini then raise exception 'A vigência final não pode ser antes da inicial.'; end if;
  if v_proj is null or not public.fat_projeto_valido(v_proj) then raise exception 'Escolha o projeto no Omie (Constante, Variavel, Pre Nota, Validação ou Projeto 30-).'; end if;
  if v_ind is null or v_ind not in ('IGP-M', 'IPCA', 'INPC', 'IPC', 'Sem índice') then raise exception 'Escolha o índice de reajuste aplicado.'; end if;
  if v_mod is null or v_mod not in ('Automática', 'Aditivo') then raise exception 'Escolha o tipo de renovação (Automática ou Aditivo).'; end if;
  if v_cini is null then raise exception 'Informe quando começa a cobrança recorrente (mensalidade).'; end if;
  if coalesce(v_impv, 0) < 0 then raise exception 'O valor da implantação não pode ser negativo.'; end if;
  if coalesce(v_impv, 0) > 0 and v_impd is null then raise exception 'Informe a data em que a implantação será faturada.'; end if;
  if v_fid is null or v_fid < 0 or v_fid > 120 then raise exception 'Informe a fidelidade do cliente em meses (0 = sem fidelidade).'; end if;
  if v_dpct is not null and (v_dpct <= 0 or v_dpct > 1) then raise exception 'O desconto deve estar entre 0 e 100%%.'; end if;
  if p -> 'servicos' is null or jsonb_typeof(p -> 'servicos') <> 'array' or jsonb_array_length(p -> 'servicos') = 0 then raise exception 'Informe ao menos um serviço com o valor da cobrança.'; end if;
  if exists (select 1 from public.contratos where numero = v_num) then raise exception 'O contrato % já está cadastrado.', v_num; end if;

  insert into public.clientes (cnpj, razao_social) values (v_cnpj, v_nome) on conflict (cnpj) do nothing;
  insert into public.contratos (numero, cnpj, situacao, dia_faturamento, vigencia_inicial, vigencia_final, valor_mensal, tipo_faturamento, periodicidade_meses, vendedor, observacoes, fidelidade_meses, fidelidade_inicio, implantacao_valor, implantacao_faturar_em, cobranca_inicio)
  values (v_num, v_cnpj, v_sit, nullif(p ->> 'dia_faturamento', '')::int, v_ini, v_fim, coalesce(nullif(p ->> 'valor_mensal', '')::numeric, 0), nullif(trim(coalesce(p ->> 'tipo_faturamento', '')), ''),
          coalesce(nullif(p ->> 'periodicidade_meses', '')::int, 1), nullif(trim(coalesce(p ->> 'vendedor', '')), ''), nullif(trim(coalesce(p ->> 'observacoes', '')), ''), v_fid, case when v_fid > 0 then coalesce(v_fini, v_ini) end,
          coalesce(v_impv, 0), case when coalesce(v_impv, 0) > 0 then v_impd end, v_cini);   -- implantação zero = sem implantação
  insert into public.renovacao_perfil (numero_contrato, indice, tipo_pagamento, modelo_renovacao, observacoes)
  values (v_num, v_ind, nullif(trim(coalesce(p ->> 'tipo_pagamento', '')), ''), v_mod, null)
  on conflict (numero_contrato) do update set indice = excluded.indice, tipo_pagamento = excluded.tipo_pagamento, modelo_renovacao = excluded.modelo_renovacao;
  insert into public.fat_contrato_projeto (contrato, projeto_omie, atualizado_por) values (v_num, v_proj, auth.uid()) on conflict (contrato) do update set projeto_omie = excluded.projeto_omie;
  for s in select * from jsonb_array_elements(p -> 'servicos') loop
    perform public._contrato_servico_gravar(v_num, s, v_dpct, v_dini, v_dfim);
    v_n := v_n + 1;
  end loop;
  perform public._contrato_implantacao_sync(v_num);
  return jsonb_build_object('numero', v_num, 'servicos', v_n);
end $$;

create or replace function public.contrato_atualizar(p_numero text, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_proj text := nullif(trim(coalesce(p ->> 'projeto_omie', '')), ''); v_sit text := nullif(trim(coalesce(p ->> 'situacao', '')), '');
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para alterar contratos.' using errcode = '42501'; end if;
  if not exists (select 1 from public.contratos where numero = p_numero) then raise exception 'O contrato % não existe.', p_numero; end if;
  if v_sit is not null and v_sit not in ('Ativo', 'Suspenso', 'Cancelado') then raise exception 'Status inválido: use Ativo, Suspenso ou Cancelado.'; end if;
  if p ? 'indice' and nullif(trim(coalesce(p ->> 'indice', '')), '') is not null and (p ->> 'indice') not in ('IGP-M', 'IPCA', 'INPC', 'IPC', 'Sem índice') then raise exception 'Índice inválido.'; end if;
  if p ? 'modelo_renovacao' and nullif(trim(coalesce(p ->> 'modelo_renovacao', '')), '') is not null and (p ->> 'modelo_renovacao') not in ('Automática', 'Aditivo') then raise exception 'Tipo de renovação inválido.'; end if;
  update public.contratos c set
    situacao = coalesce(v_sit, c.situacao),
    vigencia_inicial = case when p ? 'vigencia_inicial' then nullif(p ->> 'vigencia_inicial', '')::date else c.vigencia_inicial end,
    vigencia_final = case when p ? 'vigencia_final' then nullif(p ->> 'vigencia_final', '')::date else c.vigencia_final end,
    valor_mensal = case when p ? 'valor_mensal' then coalesce(nullif(p ->> 'valor_mensal', '')::numeric, 0) else c.valor_mensal end,
    dia_faturamento = case when p ? 'dia_faturamento' then nullif(p ->> 'dia_faturamento', '')::int else c.dia_faturamento end,
    vendedor = case when p ? 'vendedor' then nullif(trim(coalesce(p ->> 'vendedor', '')), '') else c.vendedor end,
    observacoes = case when p ? 'observacoes' then nullif(trim(coalesce(p ->> 'observacoes', '')), '') else c.observacoes end,
    fidelidade_meses = case when p ? 'fidelidade_meses' then nullif(p ->> 'fidelidade_meses', '')::int else c.fidelidade_meses end,
    fidelidade_inicio = case when p ? 'fidelidade_inicio' then nullif(p ->> 'fidelidade_inicio', '')::date else c.fidelidade_inicio end,
    implantacao_valor = case when p ? 'implantacao_valor' then nullif(p ->> 'implantacao_valor', '')::numeric else c.implantacao_valor end,
    implantacao_faturar_em = case when p ? 'implantacao_faturar_em' then nullif(p ->> 'implantacao_faturar_em', '')::date else c.implantacao_faturar_em end,
    cobranca_inicio = case when p ? 'cobranca_inicio' then nullif(p ->> 'cobranca_inicio', '')::date else c.cobranca_inicio end
   where c.numero = p_numero;
  if exists (select 1 from public.contratos c where c.numero = p_numero and coalesce(c.implantacao_valor, 0) > 0 and c.implantacao_faturar_em is null) then raise exception 'Informe a data em que a implantação será faturada.'; end if;
  if p ? 'indice' or p ? 'modelo_renovacao' or p ? 'tipo_pagamento' then
    insert into public.renovacao_perfil (numero_contrato, indice, tipo_pagamento, modelo_renovacao)
    values (p_numero, nullif(trim(coalesce(p ->> 'indice', '')), ''), nullif(trim(coalesce(p ->> 'tipo_pagamento', '')), ''), nullif(trim(coalesce(p ->> 'modelo_renovacao', '')), ''))
    on conflict (numero_contrato) do update set
      indice = case when p ? 'indice' then excluded.indice else public.renovacao_perfil.indice end,
      tipo_pagamento = case when p ? 'tipo_pagamento' then excluded.tipo_pagamento else public.renovacao_perfil.tipo_pagamento end,
      modelo_renovacao = case when p ? 'modelo_renovacao' then excluded.modelo_renovacao else public.renovacao_perfil.modelo_renovacao end;
  end if;
  if p ? 'implantacao_valor' or p ? 'implantacao_faturar_em' then perform public._contrato_implantacao_sync(p_numero); end if;
  if v_proj is not null then
    if not public.fat_projeto_valido(v_proj) then raise exception 'Projeto no Omie inválido.'; end if;
    if exists (select 1 from public.fat_itens where contrato = p_numero) then perform public.fat_contrato_projeto_definir(p_numero, v_proj);
    else insert into public.fat_contrato_projeto (contrato, projeto_omie, atualizado_por) values (p_numero, v_proj, auth.uid()) on conflict (contrato) do update set projeto_omie = excluded.projeto_omie; end if;
  end if;
  return jsonb_build_object('numero', p_numero);
end $$;

create or replace function public.contrato_servico_salvar(p_contrato text, s jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para alterar contratos.' using errcode = '42501'; end if;
  if not exists (select 1 from public.contratos where numero = p_contrato) then raise exception 'O contrato % não existe.', p_contrato; end if;
  perform public._contrato_servico_gravar(p_contrato, s, null, null, null);
end $$;

create or replace function public.contrato_servico_remover(p_contrato text, p_codigo_produto text) returns int
language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para alterar contratos.' using errcode = '42501'; end if;
  delete from public.contrato_servicos where contrato = p_contrato and codigo_produto = upper(trim(p_codigo_produto));
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- cria nas unidades já vinculadas ao contrato os itens do cadastro que o modelo prevê e ainda não existem
create or replace function public.fat_contrato_aplicar_servicos(p_contrato text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  t record; u record; v_novos jsonb; v_primeira boolean; v_cri int := 0; v_srv int := 0; v_tem boolean; v_emp text; v_uni text; v_item jsonb;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para alterar contratos.' using errcode = '42501'; end if;
  for t in select * from public.contrato_servicos where contrato = p_contrato order by id loop
    v_novos := '[]'::jsonb; v_primeira := true;
    -- valor fixo cobra uma vez por contrato: só entra na primeira unidade (a menos que já exista item do serviço no contrato)
    v_tem := exists (select 1 from public.fat_itens i where i.contrato = p_contrato and i.codigo_produto = t.codigo_produto and i.status in ('ATIVO', 'SUSPENSO'));
    for u in select x.cod_empresa, x.cod_unidade from (
               select l.cod_empresa, l.cod_unidade from public.fat_unidade_contrato l where l.contrato = p_contrato
               union select i.cod_empresa, i.cod_unidade from public.fat_itens i where i.contrato = p_contrato and i.status in ('ATIVO', 'SUSPENSO') and i.cod_unidade is not null) x
              order by x.cod_unidade loop
      if exists (select 1 from public.fat_itens i where i.contrato = p_contrato and i.codigo_produto = t.codigo_produto and i.cod_empresa = u.cod_empresa and i.cod_unidade = u.cod_unidade and i.status in ('ATIVO', 'SUSPENSO')) then continue; end if;
      if t.modo = 'VALOR FIXO' and v_tem then continue; end if;
      select max(i.empresa), max(i.unidade) into v_emp, v_uni from public.fat_itens i where i.cod_empresa = u.cod_empresa and i.cod_unidade = u.cod_unidade;
      if v_emp is null or v_uni is null then select max(s.empresa), max(s.unidade) into v_emp, v_uni from public.fat_uso s where s.cod_empresa = u.cod_empresa and s.cod_unidade = u.cod_unidade; end if;
      v_item := jsonb_build_object('cod_empresa', u.cod_empresa, 'cod_unidade', u.cod_unidade, 'empresa', v_emp, 'unidade', v_uni, 'contrato', p_contrato, 'status', 'ATIVO', 'modo', t.modo,
                  'codigo_produto', t.codigo_produto, 'produto', t.produto, 'faixa_modo', t.faixa_modo, 'faixa_por_unidade', t.faixa_por_unidade, 'faixa1_por_placa', t.faixa1_por_placa,
                  'desconto_pct', t.desconto_pct, 'desconto_inicio', t.desconto_inicio, 'desconto_fim', t.desconto_fim, 'observacao', t.observacao);
      -- faixa por soma de placas: o preço fica no primeiro item e os demais só entram na soma
      if t.modo <> 'PLACA-FAIXA' or t.faixa_por_unidade or v_primeira then
        v_item := v_item || jsonb_build_object('valor_fixo', t.valor_fixo, 'placa_fixo', t.placa_fixo, 'fx1_qtd', t.fx1_qtd, 'fx1_valor', t.fx1_valor, 'fx2_qtd', t.fx2_qtd, 'fx2_valor', t.fx2_valor,
                   'fx3_qtd', t.fx3_qtd, 'fx3_valor', t.fx3_valor, 'fx4_qtd', t.fx4_qtd, 'fx4_valor', t.fx4_valor, 'fx5_qtd', t.fx5_qtd, 'fx5_valor', t.fx5_valor);
      end if;
      if v_emp is null or v_uni is null then continue; end if;   -- sem nome da empresa/unidade (ainda não veio no consolidado): fica para depois
      v_novos := v_novos || jsonb_build_array(v_item); v_primeira := false;
      if t.modo = 'VALOR FIXO' then v_tem := true; end if;
    end loop;
    if jsonb_array_length(v_novos) > 0 then perform public.fat_criar_itens(v_novos); v_cri := v_cri + jsonb_array_length(v_novos); v_srv := v_srv + 1; end if;
  end loop;
  return jsonb_build_object('itens_criados', v_cri, 'servicos', v_srv);
end $$;

-- o modelo do contrato serve de referência quando o serviço ainda não existe em nenhuma unidade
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
  if not found then
    select to_jsonb(t) into ref from public.contrato_servicos t where t.contrato = p_contrato and t.codigo_produto is not distinct from p_codigo_produto;
    if not found then raise exception 'O serviço % não existe no contrato %: adicione o serviço ao contrato primeiro.', coalesce(p_codigo_produto, '(sem código)'), p_contrato; end if;
  end if;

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

-- lista de todos os contratos, com sinais baratos de divergência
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
  calc as (select l.contrato, round(sum(l.valor_calc) filter (where l.cobra), 2) as v from public.fat_linhas l where l.competencia = (select c from comp) and l.contrato is not null group by l.contrato)
  select k.numero, k.cnpj, coalesce(cl.nome_fantasia, cl.razao_social), k.situacao, k.vigencia_inicial, k.vigencia_final, k.valor_mensal, pj.projeto_omie, rp.indice, rp.modelo_renovacao,
         coalesce(svc.n, 0), coalesce(und.n, 0),
         (select coalesce(array_agg(distinct e order by e), '{}') from unnest(coalesce(und.emp, '{}') || coalesce(emo.emp, '{}')) e),
         calc.v,
         array_remove(array[
           case when k.situacao = 'Ativo' and coalesce(svc.n, 0) = 0 then 'sem_servico' end,
           case when k.situacao = 'Ativo' and coalesce(svc.n, 0) > 0 and coalesce(und.n, 0) = 0 then 'sem_unidade' end,
           case when k.situacao = 'Ativo' and k.vigencia_final is not null and k.vigencia_final < current_date then 'vigencia_vencida' end,
           case when k.situacao = 'Ativo' and (rp.indice is null or rp.modelo_renovacao is null) then 'sem_renovacao' end,
           case when k.situacao = 'Ativo' and calc.v is not null and k.valor_mensal > 0 and abs(k.valor_mensal - calc.v) > 1 then 'valor_diverge' end,
           case when k.situacao = 'Ativo' and pj.projeto_omie is null then 'sem_projeto' end
         ], null),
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

-- ficha do contrato: tudo ligado ao nº do Omie, ao CNPJ e aos códigos de empresa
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
  select round(sum(l.valor_calc) filter (where l.cobra), 2) into v_calc from public.fat_linhas l where l.competencia = v_comp and l.contrato = p_numero;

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
    'divergencias', v_diag);
  return v_res;
end $$;

create or replace function public.fn_contrato_apontamentos(p_numero text) returns jsonb
language plpgsql stable as $$
declare v_comp date; v_exc jsonb; v_vinc jsonb;
begin
  select max(competencia) into v_comp from public.fat_linhas;
  if v_comp is null then return jsonb_build_object('competencia', null, 'excecoes', '[]'::jsonb, 'vinculos', '[]'::jsonb); end if;
  select coalesce(jsonb_agg(jsonb_build_object('tipo', e.tipo, 'severidade', e.severidade, 'unidade', e.unidade, 'detalhe', e.detalhe, 'revisada', e.revisada) order by e.severidade, e.tipo), '[]'::jsonb) into v_exc
    from public.fat_excecoes(v_comp) e where e.contrato = p_numero;
  select coalesce(to_jsonb(v.alertas), '[]'::jsonb) into v_vinc from public.fn_fat_vinculos(v_comp) v where v.contrato = p_numero;
  return jsonb_build_object('competencia', v_comp, 'excecoes', v_exc, 'vinculos', coalesce(v_vinc, '[]'::jsonb));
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
revoke execute on function public._contrato_servico_gravar(text, jsonb, numeric, date, date) from authenticated;
revoke execute on function public._contrato_implantacao_sync(text) from authenticated;

notify pgrst, 'reload schema';

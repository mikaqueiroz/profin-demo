-- ProFin — atualização 0129 a 0131 (contratos assinados: início da cobrança do serviço, aditivos, implantação, indicações de condutor, juros, marcos da régua, multa de fidelidade e aviso de reajuste). Para bancos que JÁ rodaram 0128. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0129 — Mês de início da cobrança do serviço do contrato.
-- Os contratos novos e os aditivos são assinados antes de a cobrança começar (assinado em novembro, cobrança em novembro, dezembro ou janeiro). Só o item da unidade tinha início da cobrança;
-- o serviço que está só no cadastro do contrato entrava no valor assim que o contrato ficava ativo, inflando o mês e gerando “Valor ≠ Omie”.
--   • contrato_servicos.inicio_cobranca: mês em que a cobrança do serviço começa (vazio = já cobra);
--   • fat_modelo_servicos: o serviço do cadastro só entra no valor a partir desse mês;
--   • _contrato_servico_gravar: grava o início da cobrança (e editar o preço sem informar o campo não o apaga);
--   • fat_contrato_aplicar_servicos: os itens das unidades escolhidas que ainda não têm início herdam o do serviço;
--   • fn_fat_contrato_servicos: a lista de serviços do cálculo mostra “a cobrança começa em MM/AAAA”.
-- Pode ser rodado de novo sem erro.

alter table public.contrato_servicos add column if not exists inicio_cobranca date;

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
     and date_trunc('month', coalesce(t.inicio_cobranca, k.cobranca_inicio, date '1900-01-01'))::date <= date_trunc('month', p_competencia)::date   -- só cobra a partir do mês de início da cobrança (do serviço ou, sem ele, o do contrato)
     and not exists (select 1 from public.fat_itens i where i.contrato = t.contrato and i.codigo_produto = t.codigo_produto)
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
                            'desconto_inicio', t.desconto_inicio, 'desconto_fim', t.desconto_fim, 'inicio_cobranca', t.inicio_cobranca),
         null::text, (select m.valor from public.fat_modelo_servicos(p_contrato, p_competencia) m where m.codigo_produto = t.codigo_produto),
         case when coalesce(t.inicio_cobranca, (select k.cobranca_inicio from public.contratos k where k.numero = p_contrato)) is not null and date_trunc('month', coalesce(t.inicio_cobranca, (select k.cobranca_inicio from public.contratos k where k.numero = p_contrato)))::date > (select comp from c) then 'Serviço do cadastro do contrato: a cobrança começa em ' || to_char(coalesce(t.inicio_cobranca, (select k.cobranca_inicio from public.contratos k where k.numero = p_contrato)), 'MM/YYYY') || ' e ainda não entra no valor.' else 'Serviço do cadastro do contrato, ainda sem unidades: vale o valor do cadastro (primeira faixa, valor fixo ou kit); por placa ou colaborador só com unidades.' end, 'modelo'::text
    from public.contrato_servicos t
   where t.contrato = p_contrato and not exists (select 1 from its i where i.codigo_produto = t.codigo_produto)
  order by 1
$$;
;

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
         faixa_modo, faixa1_por_placa, faixa_por_unidade, valor_fixo_por_unidade, desconto_pct, desconto_inicio, desconto_fim, inicio_cobranca, observacao, criado_por)
  values (p_contrato, v_cod, nullif(trim(coalesce(s ->> 'produto', '')), ''), v_modo, v_vf, v_pf,
          nullif(s ->> 'fx1_qtd', '')::numeric, n, nullif(s ->> 'fx2_qtd', '')::numeric, nullif(s ->> 'fx2_valor', '')::numeric, nullif(s ->> 'fx3_qtd', '')::numeric, nullif(s ->> 'fx3_valor', '')::numeric,
          nullif(s ->> 'fx4_qtd', '')::numeric, nullif(s ->> 'fx4_valor', '')::numeric, nullif(s ->> 'fx5_qtd', '')::numeric, nullif(s ->> 'fx5_valor', '')::numeric,
          case when upper(coalesce(s ->> 'faixa_modo', '')) = 'ADICIONAL' then 'ADICIONAL' else 'SUBSTITUI' end, coalesce((s ->> 'faixa1_por_placa')::boolean, false), coalesce((s ->> 'faixa_por_unidade')::boolean, false), coalesce((s ->> 'valor_fixo_por_unidade')::boolean, false),
          coalesce(nullif(s ->> 'desconto_pct', '')::numeric, p_dpct), coalesce(nullif(s ->> 'desconto_inicio', '')::date, p_dini), coalesce(nullif(s ->> 'desconto_fim', '')::date, p_dfim), nullif(s ->> 'inicio_cobranca', '')::date,
          nullif(trim(coalesce(s ->> 'observacao', '')), ''), auth.uid())
  on conflict (contrato, codigo_produto) do update set produto = excluded.produto, modo = excluded.modo, valor_fixo = excluded.valor_fixo, placa_fixo = excluded.placa_fixo,
    fx1_qtd = excluded.fx1_qtd, fx1_valor = excluded.fx1_valor, fx2_qtd = excluded.fx2_qtd, fx2_valor = excluded.fx2_valor, fx3_qtd = excluded.fx3_qtd, fx3_valor = excluded.fx3_valor,
    fx4_qtd = excluded.fx4_qtd, fx4_valor = excluded.fx4_valor, fx5_qtd = excluded.fx5_qtd, fx5_valor = excluded.fx5_valor, faixa_modo = excluded.faixa_modo, faixa1_por_placa = excluded.faixa1_por_placa,
    faixa_por_unidade = excluded.faixa_por_unidade, valor_fixo_por_unidade = excluded.valor_fixo_por_unidade,
    -- editar o preço do serviço não apaga o desconto dele (vem da concessão ou do cadastro do contrato): só muda quando a gravação traz um desconto
    desconto_pct = coalesce(excluded.desconto_pct, public.contrato_servicos.desconto_pct), desconto_inicio = case when excluded.desconto_pct is null then public.contrato_servicos.desconto_inicio else excluded.desconto_inicio end, desconto_fim = case when excluded.desconto_pct is null then public.contrato_servicos.desconto_fim else excluded.desconto_fim end, observacao = excluded.observacao,
    inicio_cobranca = case when s ? 'inicio_cobranca' then excluded.inicio_cobranca else public.contrato_servicos.inicio_cobranca end;
end $$;

create or replace function public.fat_contrato_aplicar_servicos(p_contrato text, p_unidades jsonb, p_codigos text[] default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_cod text; v_lista jsonb; r jsonb; v_srv int := 0; v_cri int := 0; v_rea int := 0; v_man int := 0; v_un int;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para corrigir o cadastro do faturamento.' using errcode = '42501'; end if;
  if not exists (select 1 from public.contratos k where k.numero = p_contrato) then raise exception 'O contrato % não está nos contratos importados do Omie.', p_contrato; end if;
  if p_unidades is null or jsonb_typeof(p_unidades) <> 'array' or jsonb_array_length(p_unidades) = 0 then raise exception 'Escolha ao menos uma unidade.'; end if;
  select count(*) into v_un from (select distinct x.cod_empresa, x.cod_unidade from jsonb_to_recordset(p_unidades) as x(cod_empresa int, cod_unidade int) where x.cod_empresa is not null and x.cod_unidade is not null) d;

  perform public.fat_vincular_unidades(p_unidades, p_contrato, false, true, true);

  for v_cod in
    select s.codigo from (
      select i.codigo_produto as codigo from public.fat_itens i
       where i.contrato = p_contrato and i.status in ('ATIVO', 'SUSPENSO') and i.cod_unidade is not null and not i.kit_contrato and i.pontual_em is null and i.modo <> 'POR KIT'
      union
      select t.codigo_produto from public.contrato_servicos t where t.contrato = p_contrato) s
     where s.codigo is not null and (p_codigos is null or s.codigo = any (p_codigos))
     order by s.codigo
  loop
    select coalesce(jsonb_agg(jsonb_build_object('cod_empresa', u.cod_empresa, 'cod_unidade', u.cod_unidade)), '[]'::jsonb) into v_lista from (
      select i.cod_empresa, i.cod_unidade from public.fat_itens i
       where i.contrato = p_contrato and i.codigo_produto = v_cod and i.status in ('ATIVO', 'SUSPENSO') and i.cod_unidade is not null and not i.kit_contrato
      union
      select x.cod_empresa, x.cod_unidade from jsonb_to_recordset(p_unidades) as x(cod_empresa int, cod_unidade int) where x.cod_empresa is not null and x.cod_unidade is not null) u;
    r := public.fat_servico_unidades_definir(p_contrato, v_cod, v_lista, 'ATIVO');
    v_srv := v_srv + 1; v_cri := v_cri + (r ->> 'criados')::int; v_rea := v_rea + (r ->> 'reativados')::int; v_man := v_man + (r ->> 'mantidos')::int;
  end loop;
  -- o início da cobrança do serviço do contrato vale para os itens das unidades escolhidas que ainda não têm início próprio
  update public.fat_itens i set inicio_cobranca = t.inicio_cobranca
    from public.contrato_servicos t
   where i.contrato = p_contrato and t.contrato = i.contrato and t.codigo_produto = i.codigo_produto and t.inicio_cobranca is not null
     and i.inicio_cobranca is null and i.status in ('ATIVO', 'SUSPENSO') and i.cod_unidade is not null and not i.kit_contrato
     and (p_codigos is null or i.codigo_produto = any (p_codigos))
     and exists (select 1 from jsonb_to_recordset(p_unidades) as x(cod_empresa int, cod_unidade int) where x.cod_empresa = i.cod_empresa and x.cod_unidade = i.cod_unidade);
  return jsonb_build_object('servicos', v_srv, 'unidades', v_un, 'criados', v_cri, 'reativados', v_rea, 'mantidos', v_man);
end $$;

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
      if t.modo = 'VALOR FIXO' and v_tem and not t.valor_fixo_por_unidade then continue; end if;   -- valor fixo constante: uma vez no contrato (a menos que seja por unidade)
      select max(i.empresa), max(i.unidade) into v_emp, v_uni from public.fat_itens i where i.cod_empresa = u.cod_empresa and i.cod_unidade = u.cod_unidade;
      if v_emp is null or v_uni is null then select max(s.empresa), max(s.unidade) into v_emp, v_uni from public.fat_uso s where s.cod_empresa = u.cod_empresa and s.cod_unidade = u.cod_unidade; end if;
      v_item := jsonb_build_object('cod_empresa', u.cod_empresa, 'cod_unidade', u.cod_unidade, 'empresa', v_emp, 'unidade', v_uni, 'contrato', p_contrato, 'status', 'ATIVO', 'modo', t.modo,
                  'codigo_produto', t.codigo_produto, 'produto', t.produto, 'faixa_modo', t.faixa_modo, 'faixa_por_unidade', t.faixa_por_unidade, 'faixa1_por_placa', t.faixa1_por_placa, 'soma_grupo', (t.modo = 'VALOR FIXO' and not t.valor_fixo_por_unidade),
                  'desconto_pct', t.desconto_pct, 'desconto_inicio', t.desconto_inicio, 'desconto_fim', t.desconto_fim, 'observacao', t.observacao);
      -- faixa por soma de placas: o preço fica no primeiro item e os demais só entram na soma
      if t.modo <> 'PLACA-FAIXA' or t.faixa_por_unidade or v_primeira then
        v_item := v_item || jsonb_build_object('valor_fixo', t.valor_fixo, 'placa_fixo', t.placa_fixo, 'fx1_qtd', t.fx1_qtd, 'fx1_valor', t.fx1_valor, 'fx2_qtd', t.fx2_qtd, 'fx2_valor', t.fx2_valor,
                   'fx3_qtd', t.fx3_qtd, 'fx3_valor', t.fx3_valor, 'fx4_qtd', t.fx4_qtd, 'fx4_valor', t.fx4_valor, 'fx5_qtd', t.fx5_qtd, 'fx5_valor', t.fx5_valor);
      end if;
      if v_emp is null or v_uni is null then continue; end if;   -- sem nome da empresa/unidade (ainda não veio no consolidado): fica para depois
      v_novos := v_novos || jsonb_build_array(v_item); v_primeira := false;
      if t.modo = 'VALOR FIXO' and not t.valor_fixo_por_unidade then v_tem := true; end if;
    end loop;
    if jsonb_array_length(v_novos) > 0 then perform public.fat_criar_itens(v_novos); v_cri := v_cri + jsonb_array_length(v_novos); v_srv := v_srv + 1; end if;
  end loop;
  update public.fat_itens i set inicio_cobranca = cs.inicio_cobranca
    from public.contrato_servicos cs
   where i.contrato = p_contrato and cs.contrato = i.contrato and cs.codigo_produto = i.codigo_produto and cs.inicio_cobranca is not null
     and i.inicio_cobranca is null and i.status in ('ATIVO', 'SUSPENSO') and i.cod_unidade is not null and not i.kit_contrato;
  return jsonb_build_object('itens_criados', v_cri, 'servicos', v_srv);
end $$;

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

revoke execute on function public._contrato_servico_gravar(text, jsonb, numeric, date, date) from authenticated;

notify pgrst, 'reload schema';
select public.registrar_versao(129, 'inicio_da_cobranca_do_servico_do_contrato');

-- ProFin 0130 — Aditivos e distratos, implantação (cobrança única) e indicações de condutor, por contrato.
-- Vem dos contratos assinados com os clientes (licenciamento do software + aditivos de inclusão de módulos + distrato de aditivo).
--   • contrato_aditivos: cada aditivo (inclusão de módulos), distrato ou outro termo assinado — tipo, data de assinatura, competência em que a cobrança começa (ou deixa de valer, no distrato),
--     serviços, valor mensal, nº do documento no Clicksign e, no distrato, qual aditivo ele desfaz;
--   • fn_aditivos_creditos: distrato com efeito a partir de uma competência já faturada vira crédito a compensar: meses já faturados × valor mensal e as notas do contrato emitidas desde então;
--     contrato_aditivo_compensar marca como tratado (cancelou a nota, restituiu ou compensou na fatura seguinte);
--   • contrato_implantacoes + fn_implantacoes: implantação é cobrança única (valor, unidades, vencimento, nota). A do contrato (já no cadastro: valor e data de faturamento) e as adicionais por aditivo
--     (cláusula 3.2.1) aparecem juntas, e o status vem do título no Omie (sem título, a vencer, atrasado, pago, cancelado);
--   • contrato_condutor / contrato_indicacoes_mes / fn_indicacoes_contrato: valor por indicação de condutor do contrato (FICI e CNH Digital — varia por contrato) e as quantidades de cada mês,
--     com o valor variável a cobrar (quantidade × valor).
-- Só administrador e analista gravam, pelas funções. Pode ser rodado de novo sem erro.

-- ── Aditivos e distratos ──
create table if not exists public.contrato_aditivos (
  id                 bigint generated always as identity primary key,
  contrato           text not null references public.contratos (numero) on delete cascade,
  tipo               text not null check (tipo in ('inclusao', 'distrato', 'reajuste', 'outro')),
  assinado_em        date,
  competencia_inicio date check (competencia_inicio is null or competencia_inicio = date_trunc('month', competencia_inicio)::date),
  servicos           text,
  valor_mensal       numeric(14, 2),
  documento          text,
  aditivo_ref        bigint references public.contrato_aditivos (id) on delete set null,
  compensado_em      date,
  observacao         text,
  criado_por         uuid default auth.uid(),
  created_at         timestamptz not null default now()
);
create index if not exists ix_contrato_aditivos_contrato on public.contrato_aditivos (contrato);
alter table public.contrato_aditivos enable row level security;
drop policy if exists contrato_aditivos_select on public.contrato_aditivos;
create policy contrato_aditivos_select on public.contrato_aditivos for select to authenticated using ((select public.is_member()));
grant select on public.contrato_aditivos to authenticated;

create or replace function public.contrato_aditivo_salvar(p jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint := nullif(p ->> 'id', '')::bigint; v_tipo text := lower(trim(coalesce(p ->> 'tipo', ''))); v_ini date := nullif(p ->> 'competencia_inicio', '')::date;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para registrar aditivos.' using errcode = '42501'; end if;
  if not exists (select 1 from public.contratos k where k.numero = p ->> 'contrato') then raise exception 'O contrato % não está nos contratos do Omie.', p ->> 'contrato'; end if;
  if v_tipo not in ('inclusao', 'distrato', 'reajuste', 'outro') then raise exception 'Escolha o tipo: inclusão, distrato, reajuste ou outro.'; end if;
  if v_tipo = 'distrato' and v_ini is null then raise exception 'Informe a partir de que competência o distrato vale (mês em que a cobrança deixa de valer).'; end if;
  if v_ini is not null then v_ini := date_trunc('month', v_ini)::date; end if;
  if v_id is null then
    insert into public.contrato_aditivos (contrato, tipo, assinado_em, competencia_inicio, servicos, valor_mensal, documento, aditivo_ref, observacao)
    values (p ->> 'contrato', v_tipo, nullif(p ->> 'assinado_em', '')::date, v_ini, nullif(trim(coalesce(p ->> 'servicos', '')), ''), nullif(p ->> 'valor_mensal', '')::numeric,
            nullif(trim(coalesce(p ->> 'documento', '')), ''), nullif(p ->> 'aditivo_ref', '')::bigint, nullif(trim(coalesce(p ->> 'observacao', '')), ''))
    returning id into v_id;
  else
    update public.contrato_aditivos set tipo = v_tipo, assinado_em = nullif(p ->> 'assinado_em', '')::date, competencia_inicio = v_ini, servicos = nullif(trim(coalesce(p ->> 'servicos', '')), ''),
           valor_mensal = nullif(p ->> 'valor_mensal', '')::numeric, documento = nullif(trim(coalesce(p ->> 'documento', '')), ''), aditivo_ref = nullif(p ->> 'aditivo_ref', '')::bigint,
           observacao = nullif(trim(coalesce(p ->> 'observacao', '')), '')
     where id = v_id and contrato = p ->> 'contrato';
    if not found then raise exception 'Aditivo não encontrado neste contrato.'; end if;
  end if;
  return v_id;
end $$;

create or replace function public.contrato_aditivo_excluir(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para registrar aditivos.' using errcode = '42501'; end if;
  delete from public.contrato_aditivos where id = p_id;
end $$;

create or replace function public.contrato_aditivo_compensar(p_id bigint, p_desfazer boolean default false) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para registrar aditivos.' using errcode = '42501'; end if;
  update public.contrato_aditivos set compensado_em = case when p_desfazer then null else public.hoje() end where id = p_id and tipo = 'distrato';
  if not found then raise exception 'Só o distrato tem crédito a compensar.'; end if;
end $$;

-- Distrato com efeito a partir de uma competência já faturada: o que foi cobrado e precisa ser cancelado, restituído ou compensado.
-- Meses já faturados = da competência do distrato até o mês de hoje (a nota do mês sai no primeiro dia útil); valor mensal = o do distrato ou o do aditivo que ele desfaz.
create or replace function public.fn_aditivos_creditos(p_contrato text default null) returns table (
  aditivo_id bigint, contrato text, competencia_inicio date, servicos text, valor_mensal numeric, meses_faturados int, valor_a_compensar numeric, compensado_em date, notas jsonb)
language sql stable as $$
  select d.id, d.contrato, d.competencia_inicio, coalesce(d.servicos, r.servicos), coalesce(d.valor_mensal, r.valor_mensal),
         m.meses::int, round(coalesce(d.valor_mensal, r.valor_mensal, 0) * m.meses, 2), d.compensado_em,
         coalesce((select jsonb_agg(jsonb_build_object('nota_fiscal', t.nota_fiscal, 'emissao', t.emissao, 'vencimento', t.vencimento, 'valor', t.valor_conta, 'situacao', t.situacao) order by t.emissao)
                     from public.vw_titulos t where t.numero_contrato = d.contrato and not t.cancelado and t.emissao >= d.competencia_inicio), '[]'::jsonb)
    from public.contrato_aditivos d
    left join public.contrato_aditivos r on r.id = d.aditivo_ref
    cross join lateral (select greatest(0, (extract(year from public.hoje())::int - extract(year from d.competencia_inicio)::int) * 12
                                          + extract(month from public.hoje())::int - extract(month from d.competencia_inicio)::int + 1) as meses) m
   where d.tipo = 'distrato' and d.competencia_inicio is not null and (p_contrato is null or d.contrato = p_contrato)
   order by d.compensado_em is not null, d.competencia_inicio desc, d.id desc
$$;

-- ── Implantação (cobrança única) ──
create table if not exists public.contrato_implantacoes (
  id          bigint generated always as identity primary key,
  contrato    text not null references public.contratos (numero) on delete cascade,
  valor       numeric(14, 2) not null check (valor > 0),
  unidades    int check (unidades is null or unidades >= 0),
  vencimento  date,
  nota_fiscal text,
  observacao  text,
  criado_por  uuid default auth.uid(),
  created_at  timestamptz not null default now()
);
create index if not exists ix_contrato_implantacoes_contrato on public.contrato_implantacoes (contrato);
alter table public.contrato_implantacoes enable row level security;
drop policy if exists contrato_implantacoes_select on public.contrato_implantacoes;
create policy contrato_implantacoes_select on public.contrato_implantacoes for select to authenticated using ((select public.is_member()));
grant select on public.contrato_implantacoes to authenticated;

create or replace function public.contrato_implantacao_salvar(p jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint := nullif(p ->> 'id', '')::bigint; v_valor numeric := nullif(p ->> 'valor', '')::numeric;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para registrar a implantação.' using errcode = '42501'; end if;
  if not exists (select 1 from public.contratos k where k.numero = p ->> 'contrato') then raise exception 'O contrato % não está nos contratos do Omie.', p ->> 'contrato'; end if;
  if coalesce(v_valor, 0) <= 0 then raise exception 'Informe o valor da implantação.'; end if;
  if v_id is null then
    insert into public.contrato_implantacoes (contrato, valor, unidades, vencimento, nota_fiscal, observacao)
    values (p ->> 'contrato', v_valor, nullif(p ->> 'unidades', '')::int, nullif(p ->> 'vencimento', '')::date, nullif(trim(coalesce(p ->> 'nota_fiscal', '')), ''), nullif(trim(coalesce(p ->> 'observacao', '')), ''))
    returning id into v_id;
  else
    update public.contrato_implantacoes set valor = v_valor, unidades = nullif(p ->> 'unidades', '')::int, vencimento = nullif(p ->> 'vencimento', '')::date,
           nota_fiscal = nullif(trim(coalesce(p ->> 'nota_fiscal', '')), ''), observacao = nullif(trim(coalesce(p ->> 'observacao', '')), '')
     where id = v_id and contrato = p ->> 'contrato';
    if not found then raise exception 'Implantação não encontrada neste contrato.'; end if;
  end if;
  return v_id;
end $$;

create or replace function public.contrato_implantacao_excluir(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para registrar a implantação.' using errcode = '42501'; end if;
  delete from public.contrato_implantacoes where id = p_id;
end $$;

-- Status da implantação a partir do título do Omie: pela nota fiscal informada ou, sem nota, pelo mesmo contrato e valor (o de vencimento mais próximo).
drop function if exists public.fn_implantacoes(text);
create or replace function public.fn_implantacoes(p_contrato text default null) returns table (
  id bigint, contrato text, valor numeric, unidades int, vencimento date, nota_fiscal text, observacao text, origem text,
  titulo_nf text, titulo_vencimento date, titulo_situacao text, status text, dias_atraso int)
language sql stable as $$
  select i.id, i.contrato, i.valor, i.unidades, i.vencimento, i.nota_fiscal, i.observacao, i.origem,
         t.nota_fiscal, t.vencimento, t.situacao,
         case when t.id_omie is null then 'sem_titulo' when t.cancelado then 'cancelado' when t.pago then 'pago'
              when t.vencido then 'atrasado' else 'a_vencer' end,
         case when t.id_omie is not null and t.vencido then t.dias_vencidos end
    from (select null::bigint as id, k.numero as contrato, k.implantacao_valor as valor, null::int as unidades, k.implantacao_faturar_em as vencimento, null::text as nota_fiscal,
                 'Implantação do contrato (cadastro do contrato)'::text as observacao, 'contrato'::text as origem
            from public.contratos k where coalesce(k.implantacao_valor, 0) > 0
          union all
          select a.id, a.contrato, a.valor, a.unidades, a.vencimento, a.nota_fiscal, a.observacao, 'aditivo' from public.contrato_implantacoes a) i
    left join lateral (
      select v.* from public.vw_titulos v
       where (i.nota_fiscal is not null and v.nota_fiscal = i.nota_fiscal)
          or (i.nota_fiscal is null and v.numero_contrato = i.contrato and abs(v.valor_conta - i.valor) < 0.01)
       order by abs(coalesce(v.vencimento, i.vencimento, public.hoje()) - coalesce(i.vencimento, v.vencimento, public.hoje())), v.vencimento desc
       limit 1) t on true
   where p_contrato is null or i.contrato = p_contrato
   order by i.vencimento desc nulls last, i.id desc
$$;

-- ── Indicação de condutor (valor variável, por contrato) ──
create table if not exists public.contrato_condutor (
  contrato   text primary key references public.contratos (numero) on delete cascade,
  fici_valor numeric(10, 2) not null default 25.00 check (fici_valor >= 0),
  cnh_valor  numeric(10, 2) not null default 5.90 check (cnh_valor >= 0),
  updated_at timestamptz not null default now()
);
create table if not exists public.contrato_indicacoes_mes (
  contrato    text not null references public.contratos (numero) on delete cascade,
  competencia date not null check (competencia = date_trunc('month', competencia)::date),
  fici_qtd    int not null default 0 check (fici_qtd >= 0),
  cnh_qtd     int not null default 0 check (cnh_qtd >= 0),
  updated_at  timestamptz not null default now(),
  primary key (contrato, competencia)
);
alter table public.contrato_condutor enable row level security;
alter table public.contrato_indicacoes_mes enable row level security;
drop policy if exists contrato_condutor_select on public.contrato_condutor;
create policy contrato_condutor_select on public.contrato_condutor for select to authenticated using ((select public.is_member()));
drop policy if exists contrato_indicacoes_mes_select on public.contrato_indicacoes_mes;
create policy contrato_indicacoes_mes_select on public.contrato_indicacoes_mes for select to authenticated using ((select public.is_member()));
grant select on public.contrato_condutor, public.contrato_indicacoes_mes to authenticated;

create or replace function public.contrato_condutor_salvar(p_contrato text, p_fici numeric, p_cnh numeric) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para alterar o contrato.' using errcode = '42501'; end if;
  if not exists (select 1 from public.contratos k where k.numero = p_contrato) then raise exception 'O contrato % não está nos contratos do Omie.', p_contrato; end if;
  if coalesce(p_fici, -1) < 0 or coalesce(p_cnh, -1) < 0 then raise exception 'Informe os valores por indicação (pode ser zero).'; end if;
  insert into public.contrato_condutor (contrato, fici_valor, cnh_valor) values (p_contrato, p_fici, p_cnh)
  on conflict (contrato) do update set fici_valor = excluded.fici_valor, cnh_valor = excluded.cnh_valor, updated_at = now();
end $$;

create or replace function public.contrato_indicacoes_registrar(p_contrato text, p_competencia date, p_fici int, p_cnh int) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para alterar o contrato.' using errcode = '42501'; end if;
  if not exists (select 1 from public.contratos k where k.numero = p_contrato) then raise exception 'O contrato % não está nos contratos do Omie.', p_contrato; end if;
  if coalesce(p_fici, -1) < 0 or coalesce(p_cnh, -1) < 0 then raise exception 'Informe as quantidades de indicações (pode ser zero).'; end if;
  insert into public.contrato_indicacoes_mes (contrato, competencia, fici_qtd, cnh_qtd) values (p_contrato, date_trunc('month', p_competencia)::date, p_fici, p_cnh)
  on conflict (contrato, competencia) do update set fici_qtd = excluded.fici_qtd, cnh_qtd = excluded.cnh_qtd, updated_at = now();
end $$;

-- Meses com indicações do contrato e o valor variável a cobrar (quantidade × valor por indicação do contrato; sem cadastro vale 25,00 o FICI e 5,90 a CNH Digital).
create or replace function public.fn_indicacoes_contrato(p_contrato text) returns table (
  competencia date, fici_qtd int, cnh_qtd int, fici_valor numeric, cnh_valor numeric, total numeric)
language sql stable as $$
  select m.competencia, m.fici_qtd, m.cnh_qtd, coalesce(c.fici_valor, 25.00), coalesce(c.cnh_valor, 5.90),
         round(m.fici_qtd * coalesce(c.fici_valor, 25.00) + m.cnh_qtd * coalesce(c.cnh_valor, 5.90), 2)
    from public.contrato_indicacoes_mes m left join public.contrato_condutor c on c.contrato = m.contrato
   where m.contrato = p_contrato
   order by m.competencia desc
$$;

grant execute on function public.contrato_aditivo_salvar(jsonb), public.contrato_aditivo_excluir(bigint), public.contrato_aditivo_compensar(bigint, boolean),
  public.fn_aditivos_creditos(text), public.contrato_implantacao_salvar(jsonb), public.contrato_implantacao_excluir(bigint), public.fn_implantacoes(text),
  public.contrato_condutor_salvar(text, numeric, numeric), public.contrato_indicacoes_registrar(text, date, int, int), public.fn_indicacoes_contrato(text) to authenticated;

notify pgrst, 'reload schema';
select public.registrar_versao(130, 'aditivos_implantacao_e_indicacoes_do_contrato');

-- ProFin 0131 — Regras dos contratos assinados: juros, marcos da régua, multa de fidelidade e aviso de reajuste fora do índice.
--   • juros de mora: o contrato (cláusula 3.5) diz multa de 2% e juros de 1% ao mês pro rata die = 1% ÷ 30 = 0,0333% ao dia; o ProFin usava 0,03% ao dia (10% a menos). Novo valor a partir de 01/11/2026;
--   • marcos da régua: 30 dias de atraso → pode suspender o acesso à plataforma (cláusula 3.6) e 60 dias → pode rescindir o contrato (cláusula 4.4). Aparecem nos marcos do cliente e dos cartões da cobrança;
--   • multa de fidelidade (cláusula 4.5.1): rescisão imotivada antes do fim do período de 12 meses paga 30% das mensalidades que faltam. fn_multa_fidelidade(contrato, data) calcula o valor
--     com a fidelidade do cadastro do contrato (início e meses) ou, sem ela, no período corrente de 12 meses a partir da vigência inicial, com o parâmetro multa_fidelidade_pct;
--   • reajuste fora do índice (cláusula 3.4, “b”): exige aviso com no mínimo 30 dias de antecedência. vw_renovacao_reajuste_manual lista os ciclos com valor negociado diferente do índice,
--     ainda não aplicados, e se o aviso (comunicação do CX) já foi feito antes do prazo.
-- Pode ser rodado de novo sem erro.

insert into public.parametros (chave, valor, descricao, grupo, vigente_desde) values
  ('juros_dia_pct', 0.000333, 'Juros ao dia (1% ao mês pro rata die, contrato cláusula 3.5) × dias vencidos', 'encargos', date '2026-11-01'),
  ('multa_fidelidade_pct', 0.30, 'Multa por rescisão imotivada antes do fim do período de 12 meses: percentual das mensalidades que faltam (contrato cláusula 4.5.1)', 'contratos', date '2000-01-01'),
  ('reajuste_manual_aviso_dias', 30, 'Reajuste fora do índice: dias de antecedência mínima para avisar o cliente (contrato cláusula 3.4, b)', 'renovacao', date '2000-01-01')
on conflict do nothing;

insert into public.regua_marcos (id, dias, nome) values
  ('suspensao_acesso', 30, 'Pode suspender o acesso à plataforma (contrato, cláusula 3.6)'),
  ('rescisao',         60, 'Pode rescindir o contrato (contrato, cláusula 4.4)')
on conflict (id) do update set dias = excluded.dias, nome = excluded.nome;

create or replace function public.fn_multa_fidelidade(p_contrato text, p_data date default null) returns jsonb
language plpgsql stable as $$
declare
  k record; v_data date := coalesce(p_data, public.hoje()); v_ini date; v_fim date; v_n int; v_meses int; v_pct numeric := public.param('multa_fidelidade_pct');
begin
  select c.vigencia_inicial, c.valor_mensal, c.fidelidade_meses, c.fidelidade_inicio into k from public.contratos c where c.numero = p_contrato;
  if not found then return null; end if;
  if coalesce(k.fidelidade_meses, 0) > 0 and k.fidelidade_inicio is not null then
    -- fidelidade cadastrada no contrato: um período só (início + meses)
    v_ini := k.fidelidade_inicio; v_fim := (k.fidelidade_inicio + make_interval(months => k.fidelidade_meses))::date;
  elsif k.vigencia_inicial is not null then
    -- períodos de 12 meses a partir da assinatura (vigência inicial); renovação automática por iguais períodos
    v_n := greatest(0, floor(((extract(year from v_data) - extract(year from k.vigencia_inicial)) * 12 + extract(month from v_data) - extract(month from k.vigencia_inicial)
                              - case when extract(day from v_data) < extract(day from k.vigencia_inicial) then 1 else 0 end) / 12.0)::int);
    v_ini := (k.vigencia_inicial + make_interval(months => 12 * v_n))::date;
    v_fim := (k.vigencia_inicial + make_interval(months => 12 * (v_n + 1)))::date;
  else
    return null;
  end if;
  -- mensalidades que faltam: meses inteiros e fração (arredonda para cima) entre a data e o fim do período
  v_meses := case when v_data >= v_fim then 0 else greatest(0, (extract(year from age(v_fim, v_data)) * 12 + extract(month from age(v_fim, v_data)))::int + case when extract(day from age(v_fim, v_data)) > 0 then 1 else 0 end) end;
  return jsonb_build_object('periodo_inicio', v_ini, 'periodo_fim', v_fim, 'mensalidades_faltantes', v_meses, 'valor_mensal', k.valor_mensal, 'percentual', v_pct,
                            'multa', round(k.valor_mensal * v_meses * v_pct, 2));
end $$;

create or replace view public.vw_renovacao_reajuste_manual with (security_invoker = true) as
select c.numero_contrato, coalesce(cl.nome_fantasia, cl.razao_social) as cliente, c.competencia, c.vigencia_final_original as vigencia, c.valor_antigo, c.valor_novo_manual,
       round(c.valor_novo_manual - c.valor_antigo, 2) as reajuste,
       (c.vigencia_final_original - public.hoje()) as dias_para_vigencia,
       (c.vigencia_final_original - public.param('reajuste_manual_aviso_dias')::int) as avisar_ate,
       c.cx_comunicacao as aviso_feito,
       case when c.cx_comunicacao then 'avisado'
            when public.hoje() > c.vigencia_final_original - public.param('reajuste_manual_aviso_dias')::int then 'prazo_vencido'
            else 'avisar' end as situacao
  from public.renovacao_ciclos c
  join public.contratos k on k.numero = c.numero_contrato
  left join public.clientes cl on cl.cnpj = k.cnpj
 where c.valor_novo_manual is not null and c.valor_novo_aplicado is null and c.vigencia_final_original >= public.hoje() - 30;

grant select on public.vw_renovacao_reajuste_manual to authenticated;
grant execute on function public.fn_multa_fidelidade(text, date) to authenticated;

notify pgrst, 'reload schema';
select public.registrar_versao(131, 'juros_marcos_fidelidade_e_aviso_de_reajuste');

-- ProFin — atualização 0120 (o desconto é do contrato: vai para os serviços do contrato, com ou sem unidades). Para bancos que JÁ rodaram 0119. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0120 — Descontos são do CONTRATO (do serviço do contrato), não da unidade.
-- Antes, aplicar a concessão só gravava o desconto nos itens das unidades; o serviço que está só no cadastro do contrato (sem unidades) ficava sem desconto e a concessão continuava “não aplicada”.
-- Agora o desconto vai para o serviço do contrato (contrato_servicos) e, quando o serviço já tem itens nas unidades, para todos eles:
--   • fat_aplicar_concessao: escolhe os módulos do contrato (com ou sem unidades); nos que ficam de fora, o desconto desta concessão é retirado;
--   • fat_concessao_pendente e o alerta “concessão não aplicada” (fn_fat_vinculos): o desconto no cadastro do contrato conta como aplicado;
--   • fat_encerrar_desconto: encerra também o desconto que ficou no serviço do contrato depois que a concessão acabou;
--   • editar o preço de um serviço do contrato (_contrato_servico_gravar) não apaga mais o desconto dele.
-- O valor do serviço sem unidades já respeita o desconto (fat_modelo_servicos). Pode ser rodado de novo sem erro.

create or replace function public.fat_aplicar_concessao(p_concessao_id bigint, p_contrato text, p_codigos text[] default null) returns int
language plpgsql security definer set search_path = public as $$
declare x record; r record; t record; v_n int := 0; v_pct numeric; v_cod text[] := '{}';
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para corrigir o cadastro do faturamento.' using errcode = '42501'; end if;
  select c.id, c.pct, c.mes_inicio, c.mes_fim, c.situacao into x from public.vw_concessoes c where c.id = p_concessao_id;
  if not found then raise exception 'Concessão % não encontrada.', p_concessao_id; end if;
  if x.situacao not in ('aprovada', 'finalizada') then raise exception 'Só concessão aprovada ou finalizada pode ser aplicada ao faturamento (situação: %).', x.situacao; end if;
  if not exists (select 1 from public.fat_itens i where i.contrato = p_contrato and i.status = 'ATIVO') and not exists (select 1 from public.contrato_servicos s where s.contrato = p_contrato) then
    raise exception 'O contrato % não tem módulos ativos.', p_contrato; end if;
  if p_codigos is not null and not exists (select 1 from public.fat_itens i where i.contrato = p_contrato and i.status = 'ATIVO' and i.codigo_produto = any (p_codigos))
     and not exists (select 1 from public.contrato_servicos s where s.contrato = p_contrato and s.codigo_produto = any (p_codigos)) then raise exception 'Escolha ao menos um módulo ativo do contrato.'; end if;
  v_pct := least(x.pct, 1);
  -- itens das unidades
  for r in select i.id, i.codigo_produto, (p_codigos is null or i.codigo_produto = any (p_codigos)) as escolhido, i.desconto_pct, i.desconto_inicio, i.desconto_fim from public.fat_itens i where i.contrato = p_contrato and i.status = 'ATIVO' order by i.id loop
    if r.escolhido then
      perform public.fat_atualizar_item(r.id, jsonb_build_object('desconto_pct', v_pct, 'desconto_inicio', x.mes_inicio, 'desconto_fim', x.mes_fim));
      v_cod := v_cod || r.codigo_produto;
    elsif r.desconto_pct is not null and abs(r.desconto_pct - v_pct) < 0.0005 and r.desconto_inicio is not distinct from x.mes_inicio and r.desconto_fim is not distinct from x.mes_fim then
      perform public.fat_atualizar_item(r.id, jsonb_build_object('desconto_pct', null, 'desconto_inicio', null, 'desconto_fim', null));
    end if;
  end loop;
  -- serviços do contrato (cadastro): valem com ou sem unidades
  for t in select s.id, s.codigo_produto, (p_codigos is null or s.codigo_produto = any (p_codigos)) as escolhido, s.desconto_pct, s.desconto_inicio, s.desconto_fim from public.contrato_servicos s where s.contrato = p_contrato order by s.id loop
    if t.escolhido then
      update public.contrato_servicos set desconto_pct = v_pct, desconto_inicio = x.mes_inicio, desconto_fim = x.mes_fim where id = t.id;
      v_cod := v_cod || t.codigo_produto;
    elsif t.desconto_pct is not null and abs(t.desconto_pct - v_pct) < 0.0005 and t.desconto_inicio is not distinct from x.mes_inicio and t.desconto_fim is not distinct from x.mes_fim then
      update public.contrato_servicos set desconto_pct = null, desconto_inicio = null, desconto_fim = null where id = t.id;
    end if;
  end loop;
  select count(distinct c) into v_n from unnest(v_cod) c;
  return v_n;
end $$;

create or replace function public.fat_concessao_pendente(p_competencia date, p_contrato text) returns boolean
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  k as (select cnpj from public.contratos where numero = p_contrato)
  select exists (
    select 1 from public.vw_concessoes x, c, k
     where x.situacao in ('aprovada', 'finalizada') and x.mes_inicio <= c.comp and x.mes_fim >= c.comp
       and (x.contrato = p_contrato or (x.contrato is null and x.cnpj = k.cnpj
            and (select count(distinct i.contrato) from public.fat_itens i join public.contratos c2 on c2.numero = i.contrato where c2.cnpj = k.cnpj and i.status = 'ATIVO') = 1))
       and not exists (select 1 from public.fat_itens i where i.contrato = p_contrato and i.status = 'ATIVO' and i.desconto_pct is not null and i.desconto_pct >= least(x.pct, 1) - 0.0005
                          and c.comp >= coalesce(date_trunc('month', i.desconto_inicio)::date, c.comp) and (i.desconto_fim is null or c.comp <= i.desconto_fim))
       and not exists (select 1 from public.contrato_servicos t where t.contrato = p_contrato and t.desconto_pct is not null and t.desconto_pct >= least(x.pct, 1) - 0.0005
                          and c.comp >= coalesce(date_trunc('month', t.desconto_inicio)::date, c.comp) and (t.desconto_fim is null or c.comp <= t.desconto_fim))
       and not exists (select 1 from public.fat_vinculo_revisoes r where r.competencia = c.comp and r.contrato = p_contrato and r.alerta = 'concessao_nao_aplicada'))
$$;

create or replace function public.fat_encerrar_desconto(p_contrato text, p_competencia date) returns int
language plpgsql security definer set search_path = public as $$
declare v_comp date := date_trunc('month', p_competencia)::date; r record; v_fim date; v_n int := 0;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para corrigir o cadastro do faturamento.' using errcode = '42501'; end if;
  if public.fat_concessao_em_vigor(v_comp, p_contrato) then raise exception 'O contrato tem concessão em vigor neste mês: o desconto vale. Use “Aplicar no cálculo” para escolher os módulos.'; end if;
  for r in select i.id, i.desconto_pct from public.fat_itens i
            where i.contrato = p_contrato and i.status = 'ATIVO' and i.desconto_pct is not null and (i.desconto_fim is null or i.desconto_fim >= v_comp) and coalesce(date_trunc('month', i.desconto_inicio)::date, v_comp) <= v_comp
            order by i.id loop
    select max(x.mes_fim) into v_fim from public.vw_concessoes x
     where x.situacao in ('aprovada', 'finalizada') and x.mes_fim < v_comp and abs(least(x.pct, 1) - r.desconto_pct) < 0.0005
       and (x.contrato = p_contrato or (x.contrato is null and x.cnpj = (select cnpj from public.contratos where numero = p_contrato)));
    if v_fim is not null then
      perform public.fat_atualizar_item(r.id, jsonb_build_object('desconto_fim', v_fim));
    else
      perform public.fat_atualizar_item(r.id, jsonb_build_object('desconto_pct', null, 'desconto_inicio', null, 'desconto_fim', null));
    end if;
    v_n := v_n + 1;
  end loop;
  -- o mesmo no cadastro do contrato
  for r in select s.id, s.desconto_pct from public.contrato_servicos s
            where s.contrato = p_contrato and s.desconto_pct is not null and (s.desconto_fim is null or s.desconto_fim >= v_comp) and coalesce(date_trunc('month', s.desconto_inicio)::date, v_comp) <= v_comp
            order by s.id loop
    select max(x.mes_fim) into v_fim from public.vw_concessoes x
     where x.situacao in ('aprovada', 'finalizada') and x.mes_fim < v_comp and abs(least(x.pct, 1) - r.desconto_pct) < 0.0005
       and (x.contrato = p_contrato or (x.contrato is null and x.cnpj = (select cnpj from public.contratos where numero = p_contrato)));
    if v_fim is not null then
      update public.contrato_servicos set desconto_fim = v_fim where id = r.id;
    else
      update public.contrato_servicos set desconto_pct = null, desconto_inicio = null, desconto_fim = null where id = r.id;
    end if;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

create or replace function public.fn_fat_vinculos(p_competencia date) returns table (
  contrato text,
  emitido numeric, qtd_titulos int, notas text,
  anual_total numeric, anual_faturado boolean, anual_valor_faturado numeric, anual_alerta text,
  ren_competencia date, ren_status text, ren_valor_antigo numeric, ren_valor_novo numeric, ren_indice text, ren_taxa numeric, ren_isento boolean, ren_nova_vigencia date,
  ren_reajuste_pct numeric, ren_reajuste_aplicado boolean, ren_reajuste_aplicado_em timestamptz,
  conc_id bigint, conc_tipo text, conc_pct numeric, conc_inicio date, conc_fim date, conc_situacao text, conc_qtd int, desconto_itens_pct numeric,
  analise_critica text, analise_variacao numeric, analise_conferido boolean, analise_motivo text,
  lancado_sugerido boolean,
  alertas text[], revisados jsonb)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  -- o faturamento do mês só roda no dia 1: antes de haver título emitido no mês, “lançado sem título” e “crítica na análise” não fazem sentido
  fatu as (select exists (select 1 from public.titulos t where t.numero_contrato is not null and t.emissao >= (select comp from c) and t.emissao < ((select comp from c) + interval '1 month')::date and t.situacao not ilike 'cancel%') as iniciado),
  v as (select x.* from public.vw_fat_contratos x where x.competencia = (select comp from c)),
  em as (
    select t.numero_contrato as contrato, round(sum(t.valor_conta), 2) as emitido, count(*)::int as qtd, string_agg(distinct nullif(t.nota_fiscal, ''), ', ') as notas
      from public.titulos t
     where t.numero_contrato is not null and t.emissao >= (select comp from c) and t.emissao < ((select comp from c) + interval '1 month')::date and t.situacao not ilike 'cancel%'
     group by t.numero_contrato),
  an as (select a.contrato, a.total_calculado, a.faturado, a.valor_faturado, a.alerta from public.fn_anuais_mes(p_competencia) a),
  ren as (
    select distinct on (r.numero_contrato) r.numero_contrato as contrato, r.competencia, r.status, r.valor_antigo, r.valor_novo, r.indice, r.taxa, r.isento_reajuste, r.nova_vigencia
      from public.vw_renovacao_pipeline r
     where r.competencia <= (select comp from c) and r.competencia >= ((select comp from c) - interval '12 months')::date
     order by r.numero_contrato, r.competencia desc),
  rj as (select r.contrato, r.ciclo_competencia, r.aplicado_em from public.fat_reajustes_aplicados r),
  cnpjs as (select k.numero as contrato, k.cnpj from public.contratos k join v on v.contrato = k.numero),
  anf as (select a.cnpj, a.critica, a.variacao, a.conferido, a.motivo from public.fn_analise_faturamento(p_competencia) a),
  conc as (
    select distinct on (z.contrato) z.contrato, z.id, z.tipo, z.pct, z.mes_inicio, z.mes_fim, z.situacao
      from (select cn.contrato, x.id, x.tipo, x.pct, x.mes_inicio, x.mes_fim, x.situacao
              from cnpjs cn
              join public.vw_concessoes x on (x.contrato = cn.contrato or (x.contrato is null and x.cnpj = cn.cnpj and (select count(*) from cnpjs c2 where c2.cnpj = cn.cnpj) = 1))
             where x.situacao in ('aprovada', 'finalizada') and x.mes_inicio <= (select comp from c) and x.mes_fim >= (select comp from c)) z
     order by z.contrato, z.pct desc, z.id desc),
  conc_n as (select z.contrato, count(*)::int as n from (
    select cn.contrato from cnpjs cn join public.vw_concessoes x on (x.contrato = cn.contrato or (x.contrato is null and x.cnpj = cn.cnpj and (select count(*) from cnpjs c2 where c2.cnpj = cn.cnpj) = 1))
     where x.situacao in ('aprovada', 'finalizada') and x.mes_inicio <= (select comp from c) and x.mes_fim >= (select comp from c)) z group by z.contrato),
  di as (
    select u.contrato, max(u.pct) as pct from (
      select i.contrato, i.desconto_pct as pct from public.fat_itens i, c
       where i.status in ('ATIVO', 'SUSPENSO') and i.contrato is not null and i.desconto_pct is not null
         and c.comp >= coalesce(date_trunc('month', i.desconto_inicio)::date, c.comp) and (i.desconto_fim is null or c.comp <= i.desconto_fim)
      union all
      select t.contrato, t.desconto_pct from public.contrato_servicos t, c
       where t.desconto_pct is not null and c.comp >= coalesce(date_trunc('month', t.desconto_inicio)::date, c.comp) and (t.desconto_fim is null or c.comp <= t.desconto_fim)) u
     group by u.contrato),
  rv as (select r.contrato, r.alerta, r.status, r.nota, r.por_nome, r.em from public.fat_vinculo_revisoes r where r.competencia = (select comp from c)),
  x as (
    select v.contrato as contrato, v.faturado as lancado_flag, v.anual, v.anual_fatura_no_mes, v.valor_novo,
           em.emitido, em.qtd, em.notas,
           an.contrato as an_contrato, an.total_calculado, an.faturado as an_faturado, an.valor_faturado, an.alerta as an_alerta,
           ren.competencia as ren_comp, ren.status as ren_status, ren.valor_antigo, ren.valor_novo as ren_valor_novo, ren.indice, ren.taxa, ren.isento_reajuste, ren.nova_vigencia,
           rj.aplicado_em as rj_em, (rj.contrato is not null) as rj_aplicado,
           conc.id as conc_id, conc.tipo, conc.pct, conc.mes_inicio, conc.mes_fim, conc.situacao as conc_situacao, coalesce(conc_n.n, 0) as conc_qtd, di.pct as di_pct,
           anf.critica, anf.variacao, anf.conferido as anf_conferido, anf.motivo as anf_motivo,
           (not v.faturado and em.emitido is not null and v.valor_novo > 0 and abs(em.emitido - v.valor_novo) <= 1 and (not v.anual or v.anual_fatura_no_mes)) as sugerido,
           array_remove(array[
             case when em.emitido is not null and (not v.anual or v.anual_fatura_no_mes) and abs(em.emitido - v.valor_novo) > 1 then 'emitido_diverge' end,
             case when v.faturado and em.emitido is null and (select iniciado from fatu) then 'lancado_sem_titulo' end,
             case when v.anual_fatura_no_mes and an.contrato is not null and abs(v.valor_novo - an.total_calculado) > 1 then 'anual_diverge' end,
             case when v.anual_fatura_no_mes and not coalesce(an.faturado, false) then 'anual_nao_faturado' end,
             case when ren.competencia = (select comp from c) and ren.status <> 'renovado' then 'renovacao_pendente' end,
             case when ren.status = 'renovado' and ren.competencia >= ((select comp from c) - interval '2 months')::date and v.etapa in ('Constantes', 'Pré-notas') and abs(v.valor_novo - ren.valor_novo) > 1 then 'renovacao_valor_diferente' end,
             case when ren.status = 'renovado' and ren.competencia >= ((select comp from c) - interval '1 month')::date and abs(coalesce(ren.valor_novo, ren.valor_antigo) - ren.valor_antigo) > 0.01 and rj.contrato is null then 'reajuste_nao_aplicado' end,
             case when conc.id is not null and (di.pct is null or di.pct < conc.pct - 0.0005) then 'concessao_nao_aplicada' end,
             case when di.pct is not null and conc.id is null then 'desconto_sem_concessao' end,
             case when anf.critica is not null and not anf.conferido and (select iniciado from fatu) then 'analise_critica' end
           ], null) as brutos
      from v
      left join em on em.contrato = v.contrato
      left join an on an.contrato = v.contrato
      left join ren on ren.contrato = v.contrato
      left join rj on rj.contrato = ren.contrato and rj.ciclo_competencia = ren.competencia
      left join conc on conc.contrato = v.contrato
      left join conc_n on conc_n.contrato = v.contrato
      left join di on di.contrato = v.contrato
      left join cnpjs on cnpjs.contrato = v.contrato
      left join anf on anf.cnpj = cnpjs.cnpj)
  select x.contrato,
         x.emitido, x.qtd, x.notas,
         x.total_calculado, x.an_faturado, x.valor_faturado, x.an_alerta,
         x.ren_comp, x.ren_status, x.valor_antigo, x.ren_valor_novo, x.indice, x.taxa, x.isento_reajuste, x.nova_vigencia,
         case when x.valor_antigo > 0 and x.ren_valor_novo is not null then round(x.ren_valor_novo / x.valor_antigo - 1, 6) end, x.rj_aplicado, x.rj_em,
         x.conc_id, x.tipo, x.pct, x.mes_inicio, x.mes_fim, x.conc_situacao, x.conc_qtd, x.di_pct,
         x.critica, x.variacao, x.anf_conferido, x.anf_motivo,
         x.sugerido,
         coalesce((select array_agg(a) from unnest(x.brutos) a where not exists (select 1 from rv where rv.contrato = x.contrato and rv.alerta = a)), '{}'::text[]),
         coalesce((select jsonb_agg(jsonb_build_object('alerta', rv.alerta, 'status', rv.status, 'nota', rv.nota, 'por', rv.por_nome, 'em', rv.em) order by rv.alerta)
                     from rv where rv.contrato = x.contrato and rv.alerta = any (x.brutos)), '[]'::jsonb)
    from x
   order by x.contrato
$$;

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
         faixa_modo, faixa1_por_placa, faixa_por_unidade, valor_fixo_por_unidade, desconto_pct, desconto_inicio, desconto_fim, observacao, criado_por)
  values (p_contrato, v_cod, nullif(trim(coalesce(s ->> 'produto', '')), ''), v_modo, v_vf, v_pf,
          nullif(s ->> 'fx1_qtd', '')::numeric, n, nullif(s ->> 'fx2_qtd', '')::numeric, nullif(s ->> 'fx2_valor', '')::numeric, nullif(s ->> 'fx3_qtd', '')::numeric, nullif(s ->> 'fx3_valor', '')::numeric,
          nullif(s ->> 'fx4_qtd', '')::numeric, nullif(s ->> 'fx4_valor', '')::numeric, nullif(s ->> 'fx5_qtd', '')::numeric, nullif(s ->> 'fx5_valor', '')::numeric,
          case when upper(coalesce(s ->> 'faixa_modo', '')) = 'ADICIONAL' then 'ADICIONAL' else 'SUBSTITUI' end, coalesce((s ->> 'faixa1_por_placa')::boolean, false), coalesce((s ->> 'faixa_por_unidade')::boolean, false), coalesce((s ->> 'valor_fixo_por_unidade')::boolean, false),
          coalesce(nullif(s ->> 'desconto_pct', '')::numeric, p_dpct), coalesce(nullif(s ->> 'desconto_inicio', '')::date, p_dini), coalesce(nullif(s ->> 'desconto_fim', '')::date, p_dfim),
          nullif(trim(coalesce(s ->> 'observacao', '')), ''), auth.uid())
  on conflict (contrato, codigo_produto) do update set produto = excluded.produto, modo = excluded.modo, valor_fixo = excluded.valor_fixo, placa_fixo = excluded.placa_fixo,
    fx1_qtd = excluded.fx1_qtd, fx1_valor = excluded.fx1_valor, fx2_qtd = excluded.fx2_qtd, fx2_valor = excluded.fx2_valor, fx3_qtd = excluded.fx3_qtd, fx3_valor = excluded.fx3_valor,
    fx4_qtd = excluded.fx4_qtd, fx4_valor = excluded.fx4_valor, fx5_qtd = excluded.fx5_qtd, fx5_valor = excluded.fx5_valor, faixa_modo = excluded.faixa_modo, faixa1_por_placa = excluded.faixa1_por_placa,
    faixa_por_unidade = excluded.faixa_por_unidade, valor_fixo_por_unidade = excluded.valor_fixo_por_unidade,
    -- editar o preço do serviço não apaga o desconto dele (vem da concessão ou do cadastro do contrato): só muda quando a gravação traz um desconto
    desconto_pct = coalesce(excluded.desconto_pct, public.contrato_servicos.desconto_pct), desconto_inicio = case when excluded.desconto_pct is null then public.contrato_servicos.desconto_inicio else excluded.desconto_inicio end, desconto_fim = case when excluded.desconto_pct is null then public.contrato_servicos.desconto_fim else excluded.desconto_fim end, observacao = excluded.observacao;
end $$;

revoke execute on function public._contrato_servico_gravar(text, jsonb, numeric, date, date) from authenticated;

notify pgrst, 'reload schema';
select public.registrar_versao(120, 'desconto_e_do_contrato_nao_da_unidade');

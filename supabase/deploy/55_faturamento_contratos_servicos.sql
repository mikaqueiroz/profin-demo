-- ProFin — atualização 0055 (faturamento: visão por contrato com as placas somadas e edição do serviço em todas as unidades do contrato). Para bancos que JÁ rodaram 0054. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0055 — Faturamento: visão por CONTRATO, com o total de placas das unidades somado, e edição do serviço de uma vez para todas as unidades do contrato.
-- O faturamento é do contrato: o que importa é o montante do contrato (unidades, placas somadas, serviços, valor). Em vez de corrigir item por item (unidade × serviço),
-- a aba Contratos mostra um contrato por linha e, dentro dele, um serviço por linha, e altera o serviço inteiro de uma vez.
--   fn_fat_contrato_totais    um contrato por linha: unidades ativas, placas somadas (cada unidade conta uma vez), serviços ativos e itens
--   fn_fat_contrato_servicos  um serviço do contrato por linha: unidades, placas somadas daquele serviço, modo, preço, faixa e valor calculado
--   fat_atualizar_servico_contrato  altera o serviço em todas as unidades do contrato; com “somar placas” o preço fica em UM item (o das demais unidades é limpo)
-- Pode ser rodado de novo sem erro.

-- Um contrato por linha (todos os contratos do cadastro). Unidades e placas contam só os itens ATIVOS; cada unidade entra uma vez, mesmo com vários serviços.
create or replace function public.fn_fat_contrato_totais(p_competencia date) returns table (
  contrato text, unidades int, placas int, servicos int, itens_ativos int, itens_total int)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  u as (select distinct i.contrato, i.cod_empresa, i.cod_unidade from public.fat_itens i where i.status = 'ATIVO' and i.contrato is not null),
  up as (
    select u.contrato, count(*)::int as unidades, coalesce(sum(us.placas), 0)::int as placas
      from u left join public.fat_uso us on us.competencia = (select comp from c) and us.cod_empresa = u.cod_empresa and us.cod_unidade = u.cod_unidade
     group by u.contrato),
  it as (
    select i.contrato, count(*) filter (where i.status = 'ATIVO')::int as itens_ativos, count(*)::int as itens_total,
           count(distinct i.codigo_produto) filter (where i.status = 'ATIVO')::int as servicos
      from public.fat_itens i where i.contrato is not null group by i.contrato)
  select it.contrato, coalesce(up.unidades, 0), coalesce(up.placas, 0), it.servicos, it.itens_ativos, it.itens_total
    from it left join up on up.contrato = it.contrato
   order by it.contrato
$$;

-- Um serviço do contrato por linha. A métrica de placas segue o serviço (placas monitoradas e indicações de condutor nos serviços de multas).
create or replace function public.fn_fat_contrato_servicos(p_competencia date, p_contrato text) returns table (
  codigo_produto text, produto text, modo text, itens_ativos int, itens_total int, unidades int, placas int, soma_grupo boolean,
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
      from its i where i.status = 'ATIVO'
     order by i.codigo_produto, (i.fx1_valor is null and i.valor_fixo is null and i.placa_fixo is null and i.kit_valor is null), i.id),
  val as (
    select l.codigo_produto, sum(l.valor_final) filter (where l.cobra) as valor
      from public.vw_fat_linhas l where l.competencia = (select comp from c) and l.contrato = p_contrato group by l.codigo_produto),
  lr as (
    select distinct on (l.codigo_produto) l.codigo_produto, l.faixa, l.memoria
      from public.vw_fat_linhas l join ref r on r.id = l.item_id where l.competencia = (select comp from c) order by l.codigo_produto)
  select g.codigo_produto, max(g.produto), (array_agg(g.modo order by g.id) filter (where g.status = 'ATIVO'))[1],
         (count(*) filter (where g.status = 'ATIVO'))::int, count(*)::int, coalesce(max(uni.unidades), 0), coalesce(max(uni.placas), 0),
         coalesce(bool_or(g.soma_grupo) filter (where g.status = 'ATIVO'), false),
         max(jsonb_build_object('valor_fixo', ref.valor_fixo, 'placa_fixo', ref.placa_fixo, 'kit_valor', ref.kit_valor, 'kit_qtd', ref.kit_qtd,
                                'fx1_qtd', ref.fx1_qtd, 'fx1_valor', ref.fx1_valor, 'fx2_qtd', ref.fx2_qtd, 'fx2_valor', ref.fx2_valor, 'fx3_qtd', ref.fx3_qtd, 'fx3_valor', ref.fx3_valor,
                                'fx4_qtd', ref.fx4_qtd, 'fx4_valor', ref.fx4_valor, 'fx5_qtd', ref.fx5_qtd, 'fx5_valor', ref.fx5_valor, 'desconto_pct', ref.desconto_pct,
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

-- Altera um serviço do contrato em todas as unidades (itens com o status informado; padrão: só os ATIVOS).
--   p_campos       mesmos campos de fat_atualizar_item (modo, preços e faixas, desconto, status, observação, cancelamento…)
--   p_soma_placas  true = cobrar pela soma das placas das unidades (o preço fica em UM item e é limpo nos demais); false = cada unidade com o seu preço; null = como está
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
  v_soma := coalesce(p_soma_placas, (select coalesce(bool_or(soma_grupo), false) from public.fat_itens where id = any (v_ids)));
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

revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;
revoke execute on function public.fat_itens_historico_trg() from authenticated;
revoke execute on function public.casos_titulos_trg() from authenticated;

notify pgrst, 'reload schema';

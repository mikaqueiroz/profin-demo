-- ProFin — atualização 0177 (todo kit de aferição é kit do contrato, não da unidade). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0177 — Todo kit de aferição é kit do CONTRATO, não da unidade.
-- Kit cadastrado por unidade dependia das unidades (e do uso de cada uma) para somar quantidade e valor; o certo é um kit por contrato, com a quantidade e o valor somados (kits do contrato, 0074).
--   • _fat_kits_contrato_definir / _fat_kits_converter: as mesmas funções da 0074 sem a checagem de perfil (uso interno: gatilho e migração); as públicas (fat_kits_contrato_definir e fat_kits_converter) continuam
--     exigindo administrador ou analista e passam a chamar as internas;
--   • a tela converte sozinha, para todos os contratos, os kits por unidade que entrarem na importação do cadastro de serviços (fat_kits_converter(null)); contrato já resolvido/faturado no mês fica de fora
--     (a trava da conversão continua) e nele vale o botão “Converter para kits do contrato” depois de destravar;
--   • converte agora todos os contratos com kit por unidade.
-- Pode ser rodado de novo sem erro.

-- Exclusão de itens sem a checagem de perfil (uso interno; o SQL Editor da migração não tem usuário logado). Mesma regra da fat_itens_excluir (0067).
create or replace function public._fat_itens_excluir_interno(p_ids jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_ult date; v_exc int := 0; v_ina int := 0; r record;
begin
  if p_ids is null or jsonb_typeof(p_ids) <> 'array' or jsonb_array_length(p_ids) = 0 then return jsonb_build_object('excluidos', 0, 'inativados', 0); end if;
  select max(competencia) into v_ult from public.fat_linhas;
  for r in
    select i.id, i.status,
           (v_ult is not null and exists (select 1 from public.fat_linhas l where l.item_id = i.id and l.competencia = (v_ult - interval '1 month')::date and l.cobra and coalesce(l.valor_calc, 0) > 0)) as cobrou_antes
      from public.fat_itens i where i.id in (select (x.value)::bigint from jsonb_array_elements_text(p_ids) x(value)) order by i.id
  loop
    if r.cobrou_antes then
      update public.fat_itens set status = 'INATIVO', editado_em = now(), editado_por = auth.uid() where id = r.id and status is distinct from 'INATIVO';
      v_ina := v_ina + 1;
    else
      insert into public.fat_itens_removidos (id, removido_por, motivo, item)
      select i.id, auth.uid(), 'Excluído pelo usuário no cadastro', to_jsonb(i) from public.fat_itens i where i.id = r.id
      on conflict (id) do update set removido_em = now(), removido_por = excluded.removido_por, item = excluded.item;
      delete from public.fat_itens where id = r.id;
      v_exc := v_exc + 1;
    end if;
  end loop;
  return jsonb_build_object('excluidos', v_exc, 'inativados', v_ina);
end $$;

create or replace function public._fat_kits_contrato_definir(p_contrato text, p_codigo_produto text, p_produto text, p_linhas jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  l record; v_cod text := upper(nullif(trim(coalesce(p_codigo_produto, '')), '')); v_prod text; v_proj text; v_emp text; v_ids bigint[] := '{}'; v_id bigint; v_rem bigint[];
  v_cri int := 0; v_alt int := 0; v_ant int := 0; v_exc jsonb; v_kits numeric; v_valor numeric;
begin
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
  if v_rem is not null then v_exc := public._fat_itens_excluir_interno(to_jsonb(v_rem)); end if;

  -- os kits por unidade antigos deste contrato e serviço deixam de contar (agora valem as linhas do contrato)
  for v_id in select i.id from public.fat_itens i where i.contrato = p_contrato and i.codigo_produto is not distinct from v_cod and i.modo = 'POR KIT' and not i.kit_contrato and i.status = 'ATIVO' order by i.id loop
    update public.fat_itens set status = 'INATIVO', editado_em = now(), editado_por = auth.uid() where id = v_id;
    v_ant := v_ant + 1;
  end loop;

  select coalesce(sum(i.kit_qtd), 0), coalesce(sum(i.kit_qtd * i.kit_valor) filter (where not i.kit_isento), 0) into v_kits, v_valor
    from public.fat_itens i where i.kit_contrato and i.contrato = p_contrato and i.codigo_produto is not distinct from v_cod and i.status = 'ATIVO';
  return jsonb_build_object('criadas', v_cri, 'alteradas', v_alt, 'removidas', coalesce(cardinality(v_rem), 0), 'kits_por_unidade_desativados', v_ant, 'kits', v_kits, 'valor', v_valor);
end $$;

create or replace function public._fat_kits_converter(p_contrato text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  g record; v_lin jsonb; v_comp date; v_conv int := 0; v_sem int := 0; v_itens int := 0; v_trava jsonb := '[]'::jsonb;
begin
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
    perform public._fat_kits_contrato_definir(g.contrato, g.codigo_produto, g.produto, v_lin);
    v_conv := v_conv + 1; v_itens := v_itens + g.n;
  end loop;
  return jsonb_build_object('convertidos', v_conv, 'itens_por_unidade', v_itens, 'sem_preco_ou_quantidade', v_sem, 'travados', v_trava);
end $$;

create or replace function public.fat_kits_contrato_definir(p_contrato text, p_codigo_produto text, p_produto text, p_linhas jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para alterar o cadastro do faturamento.' using errcode = '42501'; end if;
  return public._fat_kits_contrato_definir(p_contrato, p_codigo_produto, p_produto, p_linhas);
end $$;

create or replace function public.fat_kits_converter(p_contrato text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para alterar o cadastro do faturamento.' using errcode = '42501'; end if;
  return public._fat_kits_converter(p_contrato);
end $$;

-- converte agora todos os contratos
do $$ begin perform public._fat_kits_converter(null); end $$;

revoke all on function public._fat_kits_contrato_definir(text, text, text, jsonb) from public, anon, authenticated;
revoke all on function public._fat_kits_converter(text) from public, anon, authenticated;
revoke all on function public._fat_itens_excluir_interno(jsonb) from public, anon, authenticated;
grant execute on function public.fat_kits_contrato_definir(text, text, text, jsonb), public.fat_kits_converter(text) to authenticated;
notify pgrst, 'reload schema';
select public.registrar_versao(177, 'kits_de_afericao_sempre_do_contrato');

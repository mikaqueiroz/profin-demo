-- ProFin — atualização 0191 (ativar serviço nas unidades mesmo quando ele só tem itens inativos). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0191 — Ativar serviço nas unidades de forma mais fácil.
-- Serviço que já existiu nas unidades do contrato e hoje está todo inativo (nenhuma unidade com ele) aparecia na lista, mas marcar a unidade dava
-- "O serviço … não existe no contrato … adicione o serviço ao contrato primeiro". Agora:
--   • fat_servico_unidades_definir usa o item inativo mais recente como referência (mesmo preço) quando não há item ativo nem serviço no cadastro do contrato;
--   • fat_contrato_aplicar_servicos, quando o serviço é pedido pelo código, também ativa serviço que só tem itens inativos.
-- Pode ser rodado de novo sem erro.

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
    if not found then
      -- serviço que já existiu nas unidades e hoje está todo inativo: o item inativo mais recente serve de referência (reativa/recria com o mesmo preço)
      select to_jsonb(i) into ref from public.fat_itens i where i.contrato = p_contrato and i.codigo_produto is not distinct from p_codigo_produto
       order by (i.fx1_valor is null and i.valor_fixo is null and i.placa_fixo is null and i.kit_valor is null), i.id desc limit 1;
    end if;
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
      select t.codigo_produto from public.contrato_servicos t where t.contrato = p_contrato
      union
      -- serviço escolhido pelo nome que hoje só tem itens inativos (as unidades saíram dele): volta a ser ativado nas unidades escolhidas
      select i.codigo_produto from public.fat_itens i where i.contrato = p_contrato and p_codigos is not null and i.codigo_produto = any (p_codigos)) s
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

revoke all on function public.fat_servico_unidades_definir(text, text, jsonb, text), public.fat_contrato_aplicar_servicos(text, jsonb, text[]) from public, anon;
grant execute on function public.fat_servico_unidades_definir(text, text, jsonb, text), public.fat_contrato_aplicar_servicos(text, jsonb, text[]) to authenticated;
notify pgrst, 'reload schema';
select public.registrar_versao(191, 'ativar_servico_so_inativo');

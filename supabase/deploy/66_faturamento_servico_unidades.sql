-- ProFin — atualização 0066 (faturamento: vincular cada serviço do contrato às unidades). Para bancos que JÁ rodaram 0065. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0066 — Faturamento: vincular cada serviço do contrato às unidades (quais unidades têm o serviço).
-- fat_servico_unidades_definir(contrato, serviço, unidades que DEVEM ter o serviço, status): para um serviço que já existe no contrato,
--   • unidade da lista que já tem o serviço ATIVO ou SUSPENSO → mantém;
--   • unidade da lista com o serviço INATIVO → reativa (status escolhido, ATIVO por padrão);
--   • unidade da lista sem o serviço → cria o item copiando o serviço de referência do contrato (modo, preço, faixa, desconto); no PLACA-FAIXA em regra de soma a unidade
--     entra na soma sem preço próprio; a unidade passa a contar no contrato;
--   • unidade fora da lista que tem o serviço ATIVO ou SUSPENSO → o item vira INATIVO (histórico do contratado registra).
-- Devolve {criados, reativados, desativados, mantidos}. Pode ser rodado de novo sem erro.

create or replace function public.fat_servico_unidades_definir(p_contrato text, p_codigo_produto text, p_unidades jsonb, p_status text default 'ATIVO') returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  ref public.fat_itens; u record; v_item public.fat_itens; v_cri int := 0; v_rea int := 0; v_des int := 0; v_man int := 0; v_emp text; v_uni text; v_novos jsonb := '[]'::jsonb;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para corrigir o cadastro do faturamento.' using errcode = '42501'; end if;
  if p_status not in ('ATIVO', 'SUSPENSO') then raise exception 'Status inválido: use ATIVO ou SUSPENSO.'; end if;
  if p_unidades is null or jsonb_typeof(p_unidades) <> 'array' then raise exception 'Informe as unidades do serviço.'; end if;
  select i.* into ref from public.fat_itens i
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
        'cod_empresa', u.cod_empresa, 'cod_unidade', u.cod_unidade, 'empresa', v_emp, 'unidade', v_uni, 'contrato', p_contrato, 'projeto_omie', ref.projeto_omie, 'status', p_status,
        'modo', ref.modo, 'codigo_produto', ref.codigo_produto, 'produto', ref.produto, 'valor_fixo', ref.valor_fixo, 'placa_fixo', ref.placa_fixo,
        'fx1_qtd', ref.fx1_qtd, 'fx1_valor', ref.fx1_valor, 'fx2_qtd', ref.fx2_qtd, 'fx2_valor', ref.fx2_valor, 'fx3_qtd', ref.fx3_qtd, 'fx3_valor', ref.fx3_valor,
        'fx4_qtd', ref.fx4_qtd, 'fx4_valor', ref.fx4_valor, 'fx5_qtd', ref.fx5_qtd, 'fx5_valor', ref.fx5_valor, 'kit_valor', ref.kit_valor, 'kit_qtd', ref.kit_qtd,
        'soma_grupo', ref.soma_grupo, 'faixa_modo', ref.faixa_modo, 'faixa_por_unidade', ref.faixa_por_unidade, 'desconto_pct', ref.desconto_pct, 'desconto_inicio', ref.desconto_inicio, 'desconto_fim', ref.desconto_fim));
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

notify pgrst, 'reload schema';

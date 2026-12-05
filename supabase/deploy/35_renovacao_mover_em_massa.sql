-- ProFin — atualização 0035 (pipeline de renovação: mover vários tickets de uma vez). Para bancos que JÁ rodaram 0034. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0035 — Pipeline de renovação: mover VÁRIOS tickets de uma vez para outra coluna (seleção em massa).
--
-- mover_renovacoes_em_massa aplica a mesma regra de mover_renovacao (conclui as etapas obrigatórias ANTES da coluna e reabre as demais) a cada
-- contrato escolhido, e devolve o que foi movido e o que ficou de fora, com o motivo:
--   • etapa só do modelo Aditivo: contratos do modelo Automática não entram nessa coluna;
--   • sem índice/taxa definidos: não dá para concluir "Atualização de valores no Omie" (e as etapas seguintes) sem o valor novo;
--   • valor já congelado no Omie quando a coluna pedida reabre essa etapa (a isenção/valor não pode mudar por baixo);
--   • ciclo não encontrado.
-- Um contrato com problema não impede os demais.

create or replace function public.mover_renovacoes_em_massa(p_competencia date, p_contratos text[], p_ate_ordem int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_comp date := date_trunc('month', p_competencia)::date;
  v_c text; v_modelo text; v_existe boolean; v_so_aditivo boolean;
  v_ok int := 0; v_ign jsonb := '[]'::jsonb;
begin
  if not public.has_role('admin', 'analista') then
    raise exception 'Sem permissão para mover renovações.' using errcode = '42501';
  end if;
  if coalesce(array_length(p_contratos, 1), 0) = 0 then
    raise exception 'Escolha ao menos um contrato.';
  end if;
  select g.so_aditivo into v_so_aditivo from public.renovacao_regua g where g.ordem = p_ate_ordem;

  for v_c in select distinct unnest(p_contratos) loop
    select true, x.modelo_renovacao into v_existe, v_modelo from public.renovacao_ciclos x where x.numero_contrato = v_c and x.competencia = v_comp;
    if not found then
      v_ign := v_ign || jsonb_build_object('contrato', v_c, 'motivo', 'ciclo de renovação não encontrado');
      continue;
    end if;
    if coalesce(v_so_aditivo, false) and v_modelo is distinct from 'Aditivo' then
      v_ign := v_ign || jsonb_build_object('contrato', v_c, 'motivo', 'esta etapa só vale para contratos do modelo Aditivo');
      continue;
    end if;
    begin
      perform public.mover_renovacao(v_c, v_comp, p_ate_ordem);
      v_ok := v_ok + 1;
    exception when others then
      v_ign := v_ign || jsonb_build_object('contrato', v_c, 'motivo', sqlerrm);
    end;
  end loop;

  return jsonb_build_object('movidos', v_ok, 'ignorados', v_ign);
end $$;

revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;

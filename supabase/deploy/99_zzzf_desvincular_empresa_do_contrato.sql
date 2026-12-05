-- ProFin — atualização 0184 (desvincular a empresa do Opslog de um contrato, de uma vez). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0184 — Desvincular uma empresa do Opslog de um contrato, de uma vez.
-- A empresa do Opslog (código) se ligava ao contrato por três lugares: o código do Omie da empresa (fat_empresa_omie), as unidades ligadas ao contrato (fat_unidade_contrato) e o número do contrato
-- nos itens de serviço (fat_itens). Só o primeiro tinha botão para remover. fat_empresa_desvincular(empresa, contrato) trata o vínculo como UM só e remove os três:
--   • apaga o código do Omie (o contrato) da empresa;
--   • solta as unidades dessa empresa desse contrato;
--   • tira o contrato dos itens da empresa nesse contrato (ficam sem contrato, até alguém vinculá-los a outro; o histórico do item registra a mudança).
-- Nada é apagado nem inativado: as unidades e os itens continuam existindo. Itens de outros contratos da mesma empresa não mudam. Os kits do contrato (sem empresa) não são tocados.
-- Depois, recalcule o mês. Pode ser rodado de novo sem erro.

create or replace function public.fat_empresa_desvincular(p_cod_empresa int, p_contrato text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_cod int := 0; v_uni int := 0; v_it int := 0;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para desvincular empresas de contratos.' using errcode = '42501'; end if;
  p_contrato := nullif(trim(coalesce(p_contrato, '')), '');
  if p_cod_empresa is null or p_contrato is null then raise exception 'Informe a empresa e o contrato.'; end if;

  delete from public.fat_empresa_omie where cod_empresa = p_cod_empresa and codigo_omie = p_contrato;
  get diagnostics v_cod = row_count;
  delete from public.fat_unidade_contrato where cod_empresa = p_cod_empresa and contrato = p_contrato;
  get diagnostics v_uni = row_count;
  update public.fat_itens set contrato = null, editado_em = now(), editado_por = auth.uid()
   where cod_empresa = p_cod_empresa and contrato = p_contrato;
  get diagnostics v_it = row_count;

  if v_cod = 0 and v_uni = 0 and v_it = 0 then raise exception 'A empresa % não está vinculada ao contrato %.', p_cod_empresa, p_contrato; end if;
  return jsonb_build_object('codigos', v_cod, 'unidades', v_uni, 'itens', v_it);
end $$;

grant execute on function public.fat_empresa_desvincular(int, text) to authenticated;
notify pgrst, 'reload schema';
select public.registrar_versao(184, 'desvincular_empresa_do_contrato');

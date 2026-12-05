-- ProFin — atualização 0188 (desvincular uma unidade de um contrato). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0188 — Desvincular UMA unidade de um contrato.
-- O botão Desvincular da empresa (0184) solta todas as unidades da empresa do contrato. fat_unidade_desvincular(empresa, unidade, contrato) faz o mesmo só para uma unidade:
--   • solta a unidade do contrato (fat_unidade_contrato);
--   • tira o contrato dos itens de serviço dessa unidade nesse contrato (ficam sem contrato, até alguém vinculá-los a outro; o histórico do item registra);
--   • não mexe nas outras unidades da empresa, nem no código do Omie da empresa, nem nos kits do contrato (sem unidade).
-- Nada é apagado. Depois, recalcule o mês. Pode ser rodado de novo sem erro.

create or replace function public.fat_unidade_desvincular(p_cod_empresa int, p_cod_unidade int, p_contrato text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uni int := 0; v_it int := 0;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para desvincular unidades de contratos.' using errcode = '42501'; end if;
  p_contrato := nullif(trim(coalesce(p_contrato, '')), '');
  if p_cod_empresa is null or p_cod_unidade is null or p_contrato is null then raise exception 'Informe a empresa, a unidade e o contrato.'; end if;

  delete from public.fat_unidade_contrato where cod_empresa = p_cod_empresa and cod_unidade = p_cod_unidade and contrato = p_contrato;
  get diagnostics v_uni = row_count;
  update public.fat_itens set contrato = null, editado_em = now(), editado_por = auth.uid()
   where cod_empresa = p_cod_empresa and cod_unidade = p_cod_unidade and contrato = p_contrato;
  get diagnostics v_it = row_count;

  if v_uni = 0 and v_it = 0 then raise exception 'A unidade % da empresa % não está vinculada ao contrato %.', p_cod_unidade, p_cod_empresa, p_contrato; end if;
  return jsonb_build_object('unidades', v_uni, 'itens', v_it);
end $$;

grant execute on function public.fat_unidade_desvincular(int, int, text) to authenticated;
notify pgrst, 'reload schema';
select public.registrar_versao(188, 'desvincular_unidade_do_contrato');

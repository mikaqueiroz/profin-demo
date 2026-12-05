-- ProFin — atualização 0186 (corrige os contratos já conferidos que ainda somam placas de unidade inativa e mostra o antes e o depois). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo. A última linha executa a correção do último mês calculado e mostra o resultado.

-- ProFin 0186 — Corrige os contratos já conferidos que ainda somam placas de unidade inativa.
-- A 0185 passou a ignorar as unidades inativas (relatório de placas) e as não operacionais, mas o cálculo não refaz contrato com o checklist marcado (conferido): esses ficaram com o valor antigo.
-- fat_corrigir_unidades_inativas(competência) — competência vazia = o último mês calculado:
--   • acha os contratos do mês que têm item ativo em unidade inativa ou não operacional;
--   • contrato conferido (e ainda sem pré-nota enviada nem lançamento) é reaberto (volta a “não revisado”, com nota explicando) e recalculado: o valor novo aparece e ele volta para a fila de revisão;
--   • contrato com pré-nota enviada ou já lançado NÃO é alterado (o valor já foi para o cliente): sai listado para decisão manual;
--   • contrato que não estava conferido só é recalculado (o cálculo do mês já cobre).
-- Devolve um JSON com, por contrato, o valor antes e depois. Pode ser rodado de novo sem erro (depois da correção não há mais o que reabrir).

create or replace function public.fat_corrigir_unidades_inativas(p_competencia date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_comp date := coalesce(date_trunc('month', p_competencia)::date, (select max(competencia) from public.fat_linhas));
  v_reabertos text[]; v_enviados text[]; v_antes jsonb; v_depois jsonb; v_todos text[];
begin
  if auth.uid() is not null and not public.has_role('admin', 'analista') then raise exception 'Sem permissão para corrigir o faturamento.' using errcode = '42501'; end if;
  if v_comp is null then raise exception 'Não há mês calculado.'; end if;

  select array_agg(distinct i.contrato order by i.contrato) into v_todos
    from public.fat_itens i
    join public.fat_uso u on u.competencia = v_comp and u.cod_empresa = i.cod_empresa and u.cod_unidade = i.cod_unidade
    left join public.vw_fat_unidade_inativa vi on vi.competencia = v_comp and vi.e = lower(trim(u.empresa)) and vi.un = lower(trim(u.unidade))
   where i.status = 'ATIVO' and i.contrato is not null and (vi.e is not null or (u.usada_para is not null and upper(u.usada_para) <> 'OPERACIONAL'))
     and exists (select 1 from public.fat_linhas l where l.competencia = v_comp and l.contrato = i.contrato);
  v_todos := coalesce(v_todos, '{}');

  select coalesce(array_agg(a.contrato order by a.contrato) filter (where a.pre_nota_enviada or a.faturado), '{}'),
         coalesce(array_agg(a.contrato order by a.contrato) filter (where a.conferido and not a.pre_nota_enviada and not a.faturado), '{}')
    into v_enviados, v_reabertos
    from public.fat_andamento a where a.competencia = v_comp and a.contrato = any (v_todos) and (a.conferido or a.pre_nota_enviada or a.faturado);

  select coalesce(jsonb_object_agg(v.contrato, v.valor_novo), '{}'::jsonb) into v_antes from public.vw_fat_contratos v where v.competencia = v_comp and v.contrato = any (v_todos);

  update public.fat_andamento a set conferido = false, conferido_por = null, conferido_em = null,
         nota = 'Reaberto: unidade inativa ou não operacional não conta (placas e valor recalculados)'
   where a.competencia = v_comp and a.contrato = any (v_reabertos);

  perform public.fat_calcular(v_comp);

  select coalesce(jsonb_object_agg(v.contrato, v.valor_novo), '{}'::jsonb) into v_depois from public.vw_fat_contratos v where v.competencia = v_comp and v.contrato = any (v_todos);

  return jsonb_build_object('competencia', v_comp, 'contratos_com_unidade_inativa', cardinality(v_todos),
    'reabertos_e_recalculados', (select coalesce(jsonb_agg(jsonb_build_object('contrato', c, 'antes', v_antes -> c, 'depois', v_depois -> c) order by c), '[]'::jsonb) from unnest(v_reabertos) c),
    'nao_alterados_ja_enviados_ao_cliente', (select coalesce(jsonb_agg(jsonb_build_object('contrato', c, 'valor', v_antes -> c) order by c), '[]'::jsonb) from unnest(v_enviados) c),
    'recalculados_sem_checklist', (select coalesce(jsonb_agg(jsonb_build_object('contrato', c, 'antes', v_antes -> c, 'depois', v_depois -> c) order by c), '[]'::jsonb)
                                     from unnest(v_todos) c where not (c = any (v_reabertos)) and not (c = any (v_enviados))));
end $$;

grant execute on function public.fat_corrigir_unidades_inativas(date) to authenticated;
notify pgrst, 'reload schema';
select public.registrar_versao(186, 'corrigir_contratos_travados_com_unidade_inativa');

select public.fat_corrigir_unidades_inativas(null) as resultado;

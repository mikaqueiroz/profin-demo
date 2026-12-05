-- ProFin — atualização 0087 (corrige a importação da planilha de vínculos: o Supabase recusava DELETE sem WHERE). Para bancos que JÁ rodaram 0086. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor.

-- ProFin 0087 — Faturamento: corrige a importação da planilha de vínculos no Supabase (erro "DELETE requires a WHERE clause").
-- O Supabase recusa DELETE/UPDATE sem WHERE (pg_safeupdate); o PGlite dos testes não recusava. fat_aplicar_planilha_vinculos limpava a tabela temporária com
-- "delete from _vp_l;" e agora usa "delete from _vp_l where true". Nada mais muda. Pode ser rodado de novo sem erro.

create or replace function public.fat_aplicar_planilha_vinculos(p_linhas jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_unid int := 0; v_itens int := 0; v_sem int := 0; v_ja int := 0; v_nimp jsonb; r record; x jsonb;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para corrigir o cadastro do faturamento.' using errcode = '42501'; end if;
  if p_linhas is null or jsonb_typeof(p_linhas) <> 'array' or jsonb_array_length(p_linhas) = 0 then raise exception 'A planilha de vínculos está vazia.'; end if;

  create temporary table if not exists _vp_l (cod_empresa int, cod_unidade int, contrato text, nivel int) on commit drop;
  delete from _vp_l where true;   -- o Supabase (pg_safeupdate) recusa DELETE sem WHERE
  insert into _vp_l
  select x.cod_empresa, x.cod_unidade, nullif(nullif(trim(coalesce(x.contrato, '')), '-'), ''),
         case upper(trim(coalesce(x.status, ''))) when 'ATIVO' then 1 when 'SUSPENSO' then 2 else 3 end
    from jsonb_to_recordset(p_linhas) as x(cod_empresa int, cod_unidade int, contrato text, status text)
   where x.cod_empresa is not null and x.cod_unidade is not null;

  -- unidades que já têm contrato (itens ou vínculo): não mexe
  select count(*) into v_ja from (select distinct l.cod_empresa, l.cod_unidade from _vp_l l
    where exists (select 1 from public.fat_itens i where i.cod_empresa = l.cod_empresa and i.cod_unidade = l.cod_unidade and i.contrato is not null)
       or exists (select 1 from public.fat_unidade_contrato c where c.cod_empresa = l.cod_empresa and c.cod_unidade = l.cod_unidade)) t;
  delete from _vp_l l
   where exists (select 1 from public.fat_itens i where i.cod_empresa = l.cod_empresa and i.cod_unidade = l.cod_unidade and i.contrato is not null)
      or exists (select 1 from public.fat_unidade_contrato c where c.cod_empresa = l.cod_empresa and c.cod_unidade = l.cod_unidade);

  -- contratos válidos (existem nos contratos importados), no melhor nível de cada unidade
  for r in
    with v as (select l.cod_empresa, l.cod_unidade, l.contrato, l.nivel from _vp_l l join public.contratos k on k.numero = l.contrato),
    melhor as (select cod_empresa, cod_unidade, min(nivel) as nivel from v group by cod_empresa, cod_unidade)
    select v.contrato, jsonb_agg(distinct jsonb_build_object('cod_empresa', v.cod_empresa, 'cod_unidade', v.cod_unidade)) as unidades
      from v join melhor m on m.cod_empresa = v.cod_empresa and m.cod_unidade = v.cod_unidade and m.nivel = v.nivel
     group by v.contrato order by v.contrato
  loop
    x := public.fat_vincular_unidades(r.unidades, r.contrato, false, true, true);
    v_unid := v_unid + (x ->> 'unidades')::int; v_itens := v_itens + (x ->> 'itens')::int;
  end loop;

  -- unidades da planilha sem nenhum contrato: concluídas (realmente não têm vínculo)
  with sem as (
    select l.cod_empresa, l.cod_unidade from _vp_l l group by l.cod_empresa, l.cod_unidade having bool_and(l.contrato is null))
  select count(*), coalesce(jsonb_agg(jsonb_build_object('cod_empresa', s.cod_empresa, 'cod_unidade', s.cod_unidade)), '[]'::jsonb) into v_sem, x from sem s;
  if v_sem > 0 then perform public.fat_unidade_sem_contrato_definir(x, true, 'Planilha de vínculos: sem contrato do Omie'); end if;

  -- contratos da planilha que não estão nos contratos importados (e nenhum válido): ficam para decisão
  select coalesce(jsonb_agg(jsonb_build_object('cod_empresa', t.cod_empresa, 'cod_unidade', t.cod_unidade, 'contrato', t.contrato) order by t.cod_empresa, t.cod_unidade), '[]'::jsonb) into v_nimp from (
    select l.cod_empresa, l.cod_unidade, min(l.contrato) as contrato from _vp_l l
     where l.contrato is not null
     group by l.cod_empresa, l.cod_unidade
    having not bool_or(exists (select 1 from public.contratos k where k.numero = l.contrato))
     limit 200) t;

  return jsonb_build_object('unidades_vinculadas', v_unid, 'itens', v_itens, 'concluidas_sem_contrato', v_sem, 'contrato_nao_importado', v_nimp, 'ja_tinham_contrato', v_ja);
end $$;

notify pgrst, 'reload schema';

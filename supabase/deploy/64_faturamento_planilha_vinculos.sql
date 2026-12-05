-- ProFin — atualização 0064 (faturamento: preencher os vínculos das unidades pendentes pela planilha da BASE com “Código contrato”). Para bancos que JÁ rodaram 0063. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0064 — Faturamento: preencher os vínculos unidade → contrato a partir da planilha (BASE com a coluna “Código contrato”).
-- fat_aplicar_planilha_vinculos recebe as linhas da planilha [{cod_empresa, cod_unidade, contrato, status}] e trabalha SÓ nas unidades que hoje não têm nenhum contrato
-- (sem item com contrato e sem vínculo): as que já estão em contrato não são tocadas.
--   • unidade com contrato(s) na planilha que existe(m) nos contratos importados do Omie → vincula (vale a linha de melhor status: ATIVO, depois SUSPENSO, depois os demais;
--     se houver mais de um contrato nesse mesmo nível, a unidade fica nos dois). Os itens sem contrato da unidade recebem o contrato.
--   • unidade na planilha sem nenhum contrato (vazio ou “-”) → marcada como “sem contrato do Omie (concluído)”: realmente não tem vínculo.
--   • unidade cujos contratos da planilha não estão nos contratos importados do Omie → NÃO é marcada nem vinculada; volta na lista para decisão.
--   • unidade que não está na planilha → continua pendente.
-- Devolve {unidades_vinculadas, itens, concluidas_sem_contrato, contrato_nao_importado: [...], ja_tinham_contrato, fora_da_planilha}.
-- Pode ser rodado de novo sem erro.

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

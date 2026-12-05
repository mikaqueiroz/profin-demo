-- ProFin — atualização 0154 (Projeto no Omie do contrato a partir da planilha de Contratos e Serviços importada). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0154 — Projeto no Omie do contrato a partir da planilha de Contratos e Serviços já importada.
-- Os itens importados (fat_itens) trazem o projeto/tipo; o item que já tem o contrato define o projeto do contrato sozinho (gatilho da 0067), mas o contrato cujos itens só estão ligados pelas unidades ou pela empresa do Opslog fica sem projeto (sinal “Sem projeto”).
--   • vw_contrato_itens_planilha: os itens de cada contrato (pelo contrato, pelas unidades ou pela empresa do Opslog);
--   • fn_contrato_projetos_da_planilha(contrato): os projetos válidos desses itens, com a quantidade (a tela usa como sugestão);
--   • contratos_projeto_da_planilha(): preenche de uma vez o projeto dos contratos sem projeto cujos itens trazem UM só projeto válido; os que têm mais de um ficam para escolha manual.
-- Pode ser rodado de novo sem erro.

-- itens da planilha que pertencem ao contrato: os que já trazem o contrato e os ligados a ele pelas unidades ou pela empresa do Opslog (vínculos de Faturamento)
create or replace view public.vw_contrato_itens_planilha with (security_invoker = true) as
  select i.contrato as numero, i.projeto_omie from public.fat_itens i where i.contrato is not null
  union all select u.contrato, i.projeto_omie from public.fat_itens i join public.fat_unidade_contrato u on u.cod_empresa = i.cod_empresa and u.cod_unidade = i.cod_unidade where i.contrato is null
  union all select o.codigo_omie, i.projeto_omie from public.fat_itens i join public.fat_empresa_omie o on o.cod_empresa = i.cod_empresa where i.contrato is null;
grant select on public.vw_contrato_itens_planilha to authenticated;

create or replace function public.fn_contrato_projetos_da_planilha(p_numero text)
returns table (projeto_omie text, qtd int)
language sql stable as $$
  select v.projeto_omie, count(*)::int from public.vw_contrato_itens_planilha v
   where v.numero = p_numero and public.fat_projeto_valido(v.projeto_omie)
   group by v.projeto_omie order by count(*) desc, v.projeto_omie
$$;

create or replace function public.contratos_projeto_da_planilha() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_ok int; v_amb jsonb; v_sem int;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para preencher o projeto dos contratos.' using errcode = '42501'; end if;
  with proj as (
    select k.numero, array_agg(distinct v.projeto_omie) filter (where public.fat_projeto_valido(v.projeto_omie)) as projetos
      from public.contratos k left join public.vw_contrato_itens_planilha v on v.numero = k.numero
     where not exists (select 1 from public.fat_contrato_projeto pj where pj.contrato = k.numero)
     group by k.numero),
  ins as (
    insert into public.fat_contrato_projeto (contrato, projeto_omie, atualizado_por)
    select p.numero, p.projetos[1], auth.uid() from proj p where cardinality(p.projetos) = 1
    on conflict (contrato) do nothing returning contrato)
  select (select count(*) from ins)::int,
         coalesce((select jsonb_agg(jsonb_build_object('contrato', p.numero, 'projetos', p.projetos) order by p.numero) from proj p where cardinality(p.projetos) > 1), '[]'::jsonb),
         (select count(*) from proj p where p.projetos is null or cardinality(p.projetos) = 0)::int
    into v_ok, v_amb, v_sem;
  return jsonb_build_object('aplicados', v_ok, 'ambiguos', v_amb, 'sem_item_na_planilha', v_sem);
end $$;

grant execute on function public.fn_contrato_projetos_da_planilha(text), public.contratos_projeto_da_planilha() to authenticated;

notify pgrst, 'reload schema';
select public.registrar_versao(154, 'projeto_do_contrato_pela_planilha');

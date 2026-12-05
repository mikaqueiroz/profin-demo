-- ProFin — atualização 0194 (busca de unidades direto no consolidado do Opslog, para vincular ao contrato). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0194 — Busca de unidades direto no consolidado do Opslog.
-- A lista usada para vincular unidades (fn_fat_unidades) parte do cadastro de itens e só traz do consolidado as unidades OPERACIONAIS com placas e SEM nenhum item:
-- unidade de apoio/teste/POC, unidade sem placa ou unidade que já tem item em outro contrato podiam não aparecer na hora de vincular.
-- fn_fat_uso_busca lista o que está de fato no consolidado importado do mês (qualquer tipo de uso), com o contrato em que cada unidade está hoje
-- (itens ativos/suspensos e vínculo da unidade), a busca por empresa, unidade ou código (#empresa/unidade) e o filtro "só sem contrato".
-- Pode ser rodado de novo sem erro.

create or replace function public.fn_fat_uso_busca(p_competencia date, p_busca text default null, p_so_sem_contrato boolean default false, p_limite int default 300)
returns table (cod_empresa int, cod_unidade int, empresa text, unidade text, usada_para text, placas int, contratos text[])
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  q as (select nullif(trim(lower(coalesce(p_busca, ''))), '') as b),
  base as (
    select u.cod_empresa, u.cod_unidade, u.empresa, u.unidade, u.usada_para, coalesce(u.placas, 0)::int as placas,
           coalesce((select array_agg(distinct s.x order by s.x) from (
              select i.contrato as x from public.fat_itens i where i.cod_empresa = u.cod_empresa and i.cod_unidade = u.cod_unidade and i.status in ('ATIVO', 'SUSPENSO') and i.contrato is not null
              union
              select l.contrato from public.fat_unidade_contrato l where l.cod_empresa = u.cod_empresa and l.cod_unidade = u.cod_unidade) s), '{}'::text[]) as contratos
      from public.fat_uso u
     where u.competencia = (select comp from c)
       and ((select b from q) is null
            or lower(coalesce(u.empresa, '') || ' ' || coalesce(u.unidade, '') || ' ' || u.cod_empresa || ' ' || u.cod_unidade || ' #' || u.cod_empresa || '/' || u.cod_unidade) like '%' || (select b from q) || '%'))
  select b.cod_empresa, b.cod_unidade, b.empresa, b.unidade, b.usada_para, b.placas, b.contratos
    from base b
   where not coalesce(p_so_sem_contrato, false) or cardinality(b.contratos) = 0
   order by b.empresa, b.unidade, b.cod_empresa, b.cod_unidade
   limit greatest(coalesce(p_limite, 300), 1)
$$;

grant execute on function public.fn_fat_uso_busca(date, text, boolean, int) to authenticated;
notify pgrst, 'reload schema';
select public.registrar_versao(194, 'busca_de_unidades_no_consolidado');

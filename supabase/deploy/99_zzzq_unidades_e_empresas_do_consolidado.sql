-- ProFin — atualização 0195 (unidades e empresas do Cálculo vêm do consolidado do Opslog). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0195 — Unidades e empresas do Cálculo vêm do consolidado do Opslog.
-- fn_fat_unidades partia do cadastro de itens e só trazia do consolidado a unidade OPERACIONAL com placas e sem nenhum item; fn_fat_empresas, em cima dela,
-- deixava de fora a empresa que só tinha unidade de apoio, teste, POC ou sem placa. Agora:
--   • fn_fat_unidades traz TODA unidade do consolidado importado do mês (qualquer tipo de uso), mesmo sem item; "nova" continua valendo só para a operacional com placas e sem item
--     (é ela que entra nas filas de validar), e o tipo de uso (usada_para) vem junto;
--   • fn_fat_empresas lista toda empresa que tem unidade no consolidado do mês, além das que têm serviço ativo.
-- Pode ser rodado de novo sem erro.

create or replace function public.fn_fat_unidades(p_competencia date) returns table (
  cod_empresa int, cod_unidade int, empresa text, unidade text, usada_para text, nova boolean, itens_ativos int, itens_suspensos int, itens_inativos int, placas int, contratos text[], servicos text, sem_vinculo boolean)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  it as (
    select i.cod_empresa, i.cod_unidade, max(i.empresa) as empresa, max(i.unidade) as unidade,
           (count(*) filter (where i.status = 'ATIVO'))::int as itens_ativos, (count(*) filter (where i.status = 'SUSPENSO'))::int as itens_suspensos, (count(*) filter (where i.status = 'INATIVO'))::int as itens_inativos,
           array_remove(array_agg(distinct i.contrato), null) as contratos,
           string_agg(distinct i.codigo_produto, ', ') filter (where i.status in ('ATIVO', 'SUSPENSO')) as servicos
      from public.fat_itens i where i.status in ('ATIVO', 'SUSPENSO', 'INATIVO') and i.cod_unidade is not null group by i.cod_empresa, i.cod_unidade),
  lk as (select l.cod_empresa, l.cod_unidade, array_agg(l.contrato order by l.contrato) as contratos from public.fat_unidade_contrato l group by l.cod_empresa, l.cod_unidade),
  novas as (
    select u.cod_empresa, u.cod_unidade, u.empresa, u.unidade, coalesce(u.usada_para = 'OPERACIONAL' and coalesce(u.placas, 0) > 0, false) as nova from public.fat_uso u
     where u.competencia = (select comp from c)
       and not exists (select 1 from public.fat_itens i where i.cod_empresa = u.cod_empresa and i.cod_unidade = u.cod_unidade)),
  base as (
    select it.cod_empresa, it.cod_unidade, it.empresa, it.unidade, false as nova, it.itens_ativos, it.itens_suspensos, it.itens_inativos, it.contratos, it.servicos from it
    union all
    select n.cod_empresa, n.cod_unidade, n.empresa, n.unidade, n.nova, 0, 0, 0, '{}'::text[], null::text from novas n)
  select b.cod_empresa, b.cod_unidade, b.empresa, b.unidade, us.usada_para, b.nova, b.itens_ativos, b.itens_suspensos, b.itens_inativos, coalesce(us.placas, 0)::int,
         coalesce((select array_agg(distinct x order by x) from unnest(array_remove(b.contratos || coalesce(lk.contratos, '{}'::text[]), null)) x), '{}'::text[]), b.servicos,
         (sv.cod_unidade is not null)
    from base b
    left join lk on lk.cod_empresa = b.cod_empresa and lk.cod_unidade = b.cod_unidade
    left join public.fat_unidade_sem_vinculo sv on sv.cod_empresa = b.cod_empresa and sv.cod_unidade = b.cod_unidade
    left join public.fat_uso us on us.competencia = (select comp from c) and us.cod_empresa = b.cod_empresa and us.cod_unidade = b.cod_unidade
   order by b.empresa, b.unidade, b.cod_empresa, b.cod_unidade
$$;

create or replace function public.fn_fat_empresas(p_competencia date) returns table (
  cod_empresa int, empresa text, unidades int, itens_ativos int, placas int, contratos text[], omie jsonb)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  und as (select u.* from public.fn_fat_unidades(p_competencia) u where u.itens_ativos + u.itens_suspensos > 0 or u.nova or u.usada_para is not null),
  emp as (
    select u.cod_empresa, max(u.empresa) as empresa, count(*)::int as unidades, sum(u.itens_ativos)::int as itens_ativos, sum(u.placas)::int as placas
      from und u group by u.cod_empresa
    union
    select o.cod_empresa, (select max(i.empresa) from public.fat_itens i where i.cod_empresa = o.cod_empresa), 0, 0, 0
      from public.fat_empresa_omie o where not exists (select 1 from und x where x.cod_empresa = o.cod_empresa) group by o.cod_empresa),
  ctr as (select u2.cod_empresa, array_agg(distinct x order by x) as cs from und u2 cross join lateral unnest(u2.contratos) x group by u2.cod_empresa)
  select e.cod_empresa, e.empresa, e.unidades, e.itens_ativos, e.placas, coalesce(ctr.cs, '{}'::text[]),
         coalesce((select jsonb_agg(jsonb_build_object('codigo_omie', z.codigo, 'cnpj', z.cnpj, 'cliente', z.cliente, 'situacao', z.situacao, 'observacao', z.observacao, 'origem', z.origem) order by z.codigo)
                     from (
                       select o.codigo_omie as codigo, coalesce(k.cnpj, o.cnpj) as cnpj, coalesce(cl.nome_fantasia, cl.razao_social) as cliente, k.situacao, o.observacao, 'cadastro' as origem
                         from public.fat_empresa_omie o left join public.contratos k on k.numero = o.codigo_omie left join public.clientes cl on cl.cnpj = coalesce(k.cnpj, o.cnpj)
                        where o.cod_empresa = e.cod_empresa
                       union all
                       select ct, k.cnpj, coalesce(cl.nome_fantasia, cl.razao_social), k.situacao, null::text, 'contrato'
                         from unnest(coalesce(ctr.cs, '{}'::text[])) ct left join public.contratos k on k.numero = ct left join public.clientes cl on cl.cnpj = k.cnpj
                        where not exists (select 1 from public.fat_empresa_omie o2 where o2.cod_empresa = e.cod_empresa and o2.codigo_omie = ct)) z), '[]'::jsonb)
    from emp e left join ctr on ctr.cod_empresa = e.cod_empresa
   order by e.empresa, e.cod_empresa
$$;

grant execute on function public.fn_fat_unidades(date), public.fn_fat_empresas(date) to authenticated;
notify pgrst, 'reload schema';
select public.registrar_versao(195, 'unidades_e_empresas_do_consolidado');

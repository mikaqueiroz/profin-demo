-- ProFin — atualização 0086 (faturamento: vínculos já estabelecidos valem de qualquer situação do contrato; o contrato das unidades é o código do Omie da empresa). Para bancos que JÁ rodaram 0085. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0086 — Faturamento: a sugestão de vínculo da unidade passa a respeitar o vínculo JÁ ESTABELECIDO, de qualquer situação do contrato.
-- Antes, fn_fat_unidades_contrato só sugeria contrato ATIVO e ignorava o cadastro de Empresas (fat_empresa_omie): empresa e unidades cujo contrato está
-- suspenso ou cancelado no Omie apareciam como “sem contrato”, mesmo com o vínculo já feito. Agora, na ordem:
--   1) código da empresa ligado a um contrato no cadastro de Empresas (fat_empresa_omie);
--   2) contrato das outras unidades da mesma empresa (itens de qualquer status e vínculos);
--   3) contrato do Omie cujo cliente tem o mesmo nome da empresa.
-- Em cada passo vale o contrato de melhor situação (ativo, depois suspenso, depois cancelado) e só se sugere quando há um único no melhor nível
-- (no passo 2, o mais usado). O motivo diz quando o contrato não está ativo. Nada é gravado: a sugestão só aparece na lista para o analista aplicar.
-- Pode ser rodado de novo sem erro.

create or replace function public.fn_fat_unidades_contrato(p_competencia date) returns table (
  cod_empresa int, cod_unidade int, empresa text, unidade text, usada_para text, nova boolean, itens_ativos int, placas int, contratos text[], situacao text, sugestao text, sugestao_motivo text)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  ativos as (
    select i.cod_empresa, i.cod_unidade, max(i.empresa) as empresa, max(i.unidade) as unidade, count(*)::int as itens_ativos,
           array_remove(array_agg(distinct i.contrato), null) as contratos,
           bool_or(i.contrato is null) as algum_sem
      from public.fat_itens i where i.status = 'ATIVO' and i.cod_unidade is not null group by i.cod_empresa, i.cod_unidade),
  -- unidades do consolidado do mês que ainda não existem no cadastro (nenhum item)
  novas as (
    select u.cod_empresa, u.cod_unidade, u.empresa, u.unidade
      from public.fat_uso u
     where u.competencia = (select comp from c) and not exists (select 1 from public.fat_itens i where i.cod_empresa = u.cod_empresa and i.cod_unidade = u.cod_unidade)),
  base as (
    select a.cod_empresa, a.cod_unidade, a.empresa, a.unidade, false as nova, a.itens_ativos, a.contratos, a.algum_sem from ativos a
    union all
    select n.cod_empresa, n.cod_unidade, n.empresa, n.unidade, true, 0, '{}'::text[], true from novas n),
  lk as (select l.cod_empresa, l.cod_unidade, array_agg(l.contrato order by l.contrato) as contratos from public.fat_unidade_contrato l group by l.cod_empresa, l.cod_unidade),
  und as (
    select b.cod_empresa, b.cod_unidade, b.empresa, b.unidade, b.nova, b.itens_ativos,
           (select array_agg(distinct x order by x) from unnest(array_remove(b.contratos || coalesce(lk.contratos, '{}'::text[]), null)) x) as contratos,
           (case when b.nova then lk.contratos is null else b.algum_sem end) as algum_sem
      from base b left join lk on lk.cod_empresa = b.cod_empresa and lk.cod_unidade = b.cod_unidade),
  -- 1) código da empresa ligado a contrato no cadastro de Empresas: o melhor nível (ativo, suspenso, cancelado) e só se for um único
  emo as (
    select x.cod_empresa, (array_agg(x.numero order by x.numero))[1] as contrato, (array_agg(x.situacao order by x.numero))[1] as situacao, count(*) as qtd
      from (select o.cod_empresa, k.numero, k.situacao, min(case k.situacao when 'Ativo' then 0 when 'Suspenso' then 1 else 2 end) over (partition by o.cod_empresa) as melhor,
                   case k.situacao when 'Ativo' then 0 when 'Suspenso' then 1 else 2 end as nivel
              from public.fat_empresa_omie o join public.contratos k on k.numero = o.codigo_omie) x
     where x.nivel = x.melhor group by x.cod_empresa),
  -- 2) contrato das outras unidades da mesma empresa (de qualquer situação), contado UMA vez por empresa e contrato
  emp_ctr as (
    select x.cod_empresa, x.contrato, k.situacao, count(distinct x.cod_unidade) as qtd,
           case k.situacao when 'Ativo' then 0 when 'Suspenso' then 1 else 2 end as nivel
      from (select i.contrato, i.cod_empresa, i.cod_unidade from public.fat_itens i where i.contrato is not null and i.cod_unidade is not null
            union select l.contrato, l.cod_empresa, l.cod_unidade from public.fat_unidade_contrato l) x
      join public.contratos k on k.numero = x.contrato
     group by x.cod_empresa, x.contrato, k.situacao),
  viz as (
    select distinct on (u.cod_empresa, u.cod_unidade) u.cod_empresa, u.cod_unidade, e.contrato, e.qtd, e.situacao
      from und u
      join emp_ctr e on e.cod_empresa = u.cod_empresa and not (e.contrato = any (coalesce(u.contratos, '{}'::text[])))
     where u.algum_sem
     order by u.cod_empresa, u.cod_unidade, e.nivel, e.qtd desc, e.contrato),
  -- 3) contrato do Omie cujo cliente tem o mesmo nome da empresa (de qualquer situação; vale o melhor nível, só quando é único): nomes normalizados uma vez só
  cn as materialized (
    select k.numero, k.situacao, case k.situacao when 'Ativo' then 0 when 'Suspenso' then 1 else 2 end as nivel, public.fat_norm(cl.nome_fantasia) as nf, public.fat_norm(cl.razao_social) as rs
      from public.contratos k join public.clientes cl on cl.cnpj = k.cnpj),
  en as materialized (select u.cod_empresa, public.fat_norm(max(u.empresa)) as e from und u where u.algum_sem group by u.cod_empresa),
  nome_emp as (
    select m.cod_empresa, (array_agg(m.numero order by m.numero))[1] as contrato, (array_agg(m.situacao order by m.numero))[1] as situacao, count(*) as qtd
      from (select en.cod_empresa, cn.numero, cn.situacao, cn.nivel, min(cn.nivel) over (partition by en.cod_empresa) as melhor
              from en join cn on length(en.e) >= 5 and (cn.nf = en.e or cn.rs = en.e or (length(cn.nf) >= 5 and starts_with(en.e, cn.nf)))) m
     where m.nivel = m.melhor group by m.cod_empresa),
  nome as (select u.cod_empresa, u.cod_unidade, ne.contrato, ne.qtd, ne.situacao from und u join nome_emp ne on ne.cod_empresa = u.cod_empresa where u.algum_sem)
  select u.cod_empresa, u.cod_unidade, u.empresa, u.unidade, us.usada_para, u.nova, u.itens_ativos, coalesce(us.placas, 0)::int, coalesce(u.contratos, '{}'::text[]),
         case when u.algum_sem and sv.cod_unidade is not null then 'sem_vinculo'
              when u.algum_sem then 'sem_contrato'
              when exists (select 1 from unnest(u.contratos) x where not exists (select 1 from public.contratos k where k.numero = x)) then 'inexistente'
              when exists (select 1 from unnest(u.contratos) x join public.contratos k on k.numero = x where k.situacao <> 'Ativo') then 'nao_ativo'
              when cardinality(u.contratos) > 1 then 'varios' else 'ok' end,
         case when u.algum_sem and emo.qtd = 1 and not (emo.contrato = any (coalesce(u.contratos, '{}'::text[]))) then emo.contrato
              when viz.contrato is not null then viz.contrato
              when nome.qtd = 1 then nome.contrato end,
         case when u.algum_sem and emo.qtd = 1 and not (emo.contrato = any (coalesce(u.contratos, '{}'::text[]))) then 'Código da empresa já ligado a este contrato no cadastro de Empresas' || case when emo.situacao <> 'Ativo' then ' (contrato ' || lower(emo.situacao) || ')' else '' end
              when viz.contrato is not null then 'Contrato de ' || viz.qtd || ' outra(s) unidade(s) da empresa' || case when viz.situacao <> 'Ativo' then ' (contrato ' || lower(viz.situacao) || ')' else '' end
              when nome.qtd = 1 then 'Nome do cliente no Omie igual ao da empresa' || case when nome.situacao <> 'Ativo' then ' (contrato ' || lower(nome.situacao) || ')' else '' end end
    from und u
    left join public.fat_uso us on us.competencia = (select comp from c) and us.cod_empresa = u.cod_empresa and us.cod_unidade = u.cod_unidade
    left join emo on emo.cod_empresa = u.cod_empresa
    left join viz on viz.cod_empresa = u.cod_empresa and viz.cod_unidade = u.cod_unidade
    left join nome on nome.cod_empresa = u.cod_empresa and nome.cod_unidade = u.cod_unidade
    left join public.fat_unidade_sem_vinculo sv on sv.cod_empresa = u.cod_empresa and sv.cod_unidade = u.cod_unidade
   order by u.empresa, u.unidade, u.cod_empresa, u.cod_unidade
$$;

-- Empresas: o número do contrato JÁ É o código do Omie. Os contratos que as unidades da empresa já têm (itens ou vínculos) contam como códigos da empresa
-- (origem 'contrato'), junto com os ligados à mão no cadastro (origem 'cadastro'); a empresa só fica “sem código” se não tiver nenhum dos dois.
create or replace function public.fn_fat_empresas(p_competencia date) returns table (
  cod_empresa int, empresa text, unidades int, itens_ativos int, placas int, contratos text[], omie jsonb)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  und as (select u.* from public.fn_fat_unidades(p_competencia) u where u.itens_ativos + u.itens_suspensos > 0 or u.nova),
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

notify pgrst, 'reload schema';

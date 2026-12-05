-- ProFin — atualização 0061 (faturamento: a lista de unidades × contrato estourava o tempo com o volume real; agora responde em fração de segundo). Para bancos que JÁ rodaram 0060. Pode ser rodado de novo sem erro.
-- Só SQL: não precisa publicar o site de novo.

-- ProFin 0061 — Faturamento: a lista de unidades × contrato (aba Vincular unidades e passo a passo) estourava o tempo (“statement timeout”) com o volume real.
-- Causa: a sugestão de contrato varria o cadastro e normalizava nomes uma vez POR UNIDADE (milhares de unidades × centenas de contratos). Agora a contagem por empresa e
-- contrato e a normalização dos nomes são feitas uma vez só, e o cadastro ganha índices por unidade, contrato e status. Mesmo resultado, em fração do tempo.
-- Pode ser rodado de novo sem erro.

create index if not exists fat_itens_unidade_idx on public.fat_itens (cod_empresa, cod_unidade);
create index if not exists fat_itens_contrato_idx on public.fat_itens (contrato);
create index if not exists fat_itens_status_idx on public.fat_itens (status);
create index if not exists fat_unidade_contrato_unidade_idx on public.fat_unidade_contrato (cod_empresa, cod_unidade);

create or replace function public.fn_fat_unidades_contrato(p_competencia date) returns table (
  cod_empresa int, cod_unidade int, empresa text, unidade text, usada_para text, nova boolean, itens_ativos int, placas int, contratos text[], situacao text, sugestao text, sugestao_motivo text)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  ativos as (
    select i.cod_empresa, i.cod_unidade, max(i.empresa) as empresa, max(i.unidade) as unidade, count(*)::int as itens_ativos,
           array_remove(array_agg(distinct i.contrato), null) as contratos,
           bool_or(i.contrato is null) as algum_sem
      from public.fat_itens i where i.status = 'ATIVO' group by i.cod_empresa, i.cod_unidade),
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
  -- contrato ATIVO mais usado nas outras unidades da mesma empresa: contado UMA vez por empresa e contrato (antes era uma varredura por unidade)
  emp_ctr as (
    select x.cod_empresa, x.contrato, count(distinct x.cod_unidade) as qtd
      from (select i.contrato, i.cod_empresa, i.cod_unidade from public.fat_itens i where i.status = 'ATIVO' and i.contrato is not null
            union select l.contrato, l.cod_empresa, l.cod_unidade from public.fat_unidade_contrato l) x
      join public.contratos k on k.numero = x.contrato and k.situacao = 'Ativo'
     group by x.cod_empresa, x.contrato),
  viz as (
    select distinct on (u.cod_empresa, u.cod_unidade) u.cod_empresa, u.cod_unidade, e.contrato, e.qtd
      from und u
      join emp_ctr e on e.cod_empresa = u.cod_empresa and not (e.contrato = any (coalesce(u.contratos, '{}'::text[])))
     where u.algum_sem
     order by u.cod_empresa, u.cod_unidade, e.qtd desc, e.contrato),
  -- contrato ATIVO do Omie cujo cliente tem o mesmo nome da empresa (só quando é único): os nomes são normalizados uma vez só, por empresa e por contrato
  cn as materialized (
    select k.numero, public.fat_norm(cl.nome_fantasia) as nf, public.fat_norm(cl.razao_social) as rs
      from public.contratos k join public.clientes cl on cl.cnpj = k.cnpj where k.situacao = 'Ativo'),
  en as materialized (select u.cod_empresa, public.fat_norm(max(u.empresa)) as e from und u where u.algum_sem group by u.cod_empresa),
  nome_emp as (
    select en.cod_empresa, (array_agg(cn.numero order by cn.numero))[1] as contrato, count(*) as qtd
      from en join cn on length(en.e) >= 5 and (cn.nf = en.e or cn.rs = en.e or (length(cn.nf) >= 5 and starts_with(en.e, cn.nf)))
     group by en.cod_empresa),
  nome as (select u.cod_empresa, u.cod_unidade, ne.contrato, ne.qtd from und u join nome_emp ne on ne.cod_empresa = u.cod_empresa where u.algum_sem)
  select u.cod_empresa, u.cod_unidade, u.empresa, u.unidade, us.usada_para, u.nova, u.itens_ativos, coalesce(us.placas, 0)::int, coalesce(u.contratos, '{}'::text[]),
         case when u.algum_sem then 'sem_contrato'
              when exists (select 1 from unnest(u.contratos) x where not exists (select 1 from public.contratos k where k.numero = x)) then 'inexistente'
              when exists (select 1 from unnest(u.contratos) x join public.contratos k on k.numero = x where k.situacao <> 'Ativo') then 'nao_ativo'
              when cardinality(u.contratos) > 1 then 'varios' else 'ok' end,
         case when viz.contrato is not null then viz.contrato when nome.qtd = 1 then nome.contrato end,
         case when viz.contrato is not null then 'Contrato de ' || viz.qtd || ' outra(s) unidade(s) da empresa' when nome.qtd = 1 then 'Nome do cliente no Omie igual ao da empresa' end
    from und u
    left join public.fat_uso us on us.competencia = (select comp from c) and us.cod_empresa = u.cod_empresa and us.cod_unidade = u.cod_unidade
    left join viz on viz.cod_empresa = u.cod_empresa and viz.cod_unidade = u.cod_unidade
    left join nome on nome.cod_empresa = u.cod_empresa and nome.cod_unidade = u.cod_unidade
   order by u.empresa, u.unidade, u.cod_empresa, u.cod_unidade
$$;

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

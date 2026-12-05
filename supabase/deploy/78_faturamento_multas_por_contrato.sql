-- ProFin — atualização 0078 (faturamento: quantidade de cadastros de multas por contrato). Para bancos que JÁ rodaram 0077. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0078 — Faturamento: quantidade de cadastros de MULTAS por contrato.
-- fn_fat_contrato_totais ganha multas_placas (placas monitoradas, serviço SRV00028) e multas_indicacoes (indicações de condutor, SRV00029/030/031), somadas das unidades do contrato
-- a partir das colunas “Multas - placas monitoradas” e “Multas - indicações de condutor” do consolidado. Só vêm preenchidas nos contratos que têm o serviço de multas ATIVO (nulo nos demais).
-- Pode ser rodado de novo sem erro.

drop function if exists public.fn_fat_contrato_totais(date);
create function public.fn_fat_contrato_totais(p_competencia date) returns table (
  contrato text, unidades int, placas int, servicos int, itens_ativos int, itens_total int, itens_suspensos int, unidades_suspensas int, multas_placas int, multas_indicacoes int)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  u as (
    select i.contrato, i.cod_empresa, i.cod_unidade from public.fat_itens i where i.status = 'ATIVO' and i.contrato is not null and i.cod_unidade is not null
    union select l.contrato, l.cod_empresa, l.cod_unidade from public.fat_unidade_contrato l),
  up as (
    select u.contrato, count(*)::int as unidades, coalesce(sum(us.placas), 0)::int as placas
      from u left join public.fat_uso us on us.competencia = (select comp from c) and us.cod_empresa = u.cod_empresa and us.cod_unidade = u.cod_unidade
     group by u.contrato),
  us_ as (select i.contrato, count(distinct (i.cod_empresa, i.cod_unidade))::int as unidades_suspensas from public.fat_itens i where i.status = 'SUSPENSO' and i.contrato is not null and i.cod_unidade is not null group by i.contrato),
  it as (
    select i.contrato, count(*) filter (where i.status = 'SUSPENSO')::int as itens_suspensos, count(*) filter (where i.status = 'ATIVO')::int as itens_ativos, count(*)::int as itens_total,
           count(distinct i.codigo_produto) filter (where i.status in ('ATIVO', 'SUSPENSO'))::int as servicos
      from public.fat_itens i where i.contrato is not null group by i.contrato),
  -- multas: só nos contratos com o serviço ativo; cada unidade conta uma vez (placas monitoradas = SRV00028; indicações de condutor = SRV00029, SRV00030 e SRV00031 usam a mesma quantidade)
  mu as (
    select x.contrato,
           case when bool_or(x.pl) then sum(case when x.pl then x.mp else 0 end)::int end as multas_placas,
           case when bool_or(x.ind) then sum(case when x.ind then x.mi else 0 end)::int end as multas_indicacoes
      from (select i.contrato, i.cod_empresa, i.cod_unidade, bool_or(i.codigo_produto = 'SRV00028') as pl, bool_or(i.codigo_produto in ('SRV00029', 'SRV00030', 'SRV00031')) as ind,
                   max(coalesce(us.multas_placas, us.placas, 0)) as mp, max(coalesce(us.multas_indicacoes, 0)) as mi
              from public.fat_itens i
              left join public.fat_uso us on us.competencia = (select comp from c) and us.cod_empresa = i.cod_empresa and us.cod_unidade = i.cod_unidade
             where i.status = 'ATIVO' and i.contrato is not null and i.cod_unidade is not null and i.codigo_produto in ('SRV00028', 'SRV00029', 'SRV00030', 'SRV00031')
             group by i.contrato, i.cod_empresa, i.cod_unidade) x
     group by x.contrato),
  ct as (select i.contrato from public.fat_itens i where i.contrato is not null union select l.contrato from public.fat_unidade_contrato l)
  select ct.contrato, coalesce(up.unidades, 0), coalesce(up.placas, 0), coalesce(it.servicos, 0), coalesce(it.itens_ativos, 0), coalesce(it.itens_total, 0), coalesce(it.itens_suspensos, 0), coalesce(us_.unidades_suspensas, 0), mu.multas_placas, mu.multas_indicacoes
    from ct left join it on it.contrato = ct.contrato left join up on up.contrato = ct.contrato left join us_ on us_.contrato = ct.contrato left join mu on mu.contrato = ct.contrato
   order by ct.contrato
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
do $$ begin revoke execute on function public.fat_itens_projeto_contrato_trg() from authenticated; exception when undefined_function then null; end $$;
revoke execute on function public.casos_titulos_trg() from authenticated;

notify pgrst, 'reload schema';

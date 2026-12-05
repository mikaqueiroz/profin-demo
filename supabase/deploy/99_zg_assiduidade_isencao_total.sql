-- ProFin — atualização 0134: assiduidade de faturamento não cobra nem pede validação de mês com isenção total aprovada. Rode no SQL Editor do Supabase (pode repetir).

-- ProFin 0134 — Assiduidade de faturamento: mês coberto por ISENÇÃO TOTAL aprovada não é cobrado nem precisa ser validado.
-- Concessão aprovada/finalizada com 100% de desconto e competência dentro do período (mes_inicio…mes_fim) → status 'isento'.
-- Prioridade: NF emitida (faturado) > isento > justificado. 'isento' fica fora de pendente e fora do indicador
-- (faturados ÷ (faturados + pendentes)), como o justificado, sem exigir justificativa manual.
-- Pode ser rodado de novo sem erro.

create or replace function public.fn_assiduidade(p_competencia date default public.hoje())
returns table (
  numero_contrato text, cnpj text, cliente text, dia_faturamento int, valor_mensal numeric,
  periodicidade_meses int, vendedor text, status text, qtd_titulos bigint,
  ultima_emissao date, nota_fiscal text, justificativa text, excecao_id bigint,
  validado_em timestamptz, motivo_validacao text
)
language sql stable security invoker as $$
  with par as (
    select date_trunc('month', p_competencia)::date                                   as ini,
           (date_trunc('month', p_competencia) + interval '1 month - 1 day')::date    as fim,
           public.hoje()                                                              as hj,
           (select faturamento_tolerancia_dias from public.vw_cfg)::int               as tol,
           coalesce((select assiduidade_ciclo_ultima_nf from public.vw_cfg), 0)       as ciclo
  ),
  cand as (
    select k.numero,
           (select max(t.emissao) from public.titulos t
             where t.numero_contrato = k.numero and lower(trim(t.situacao)) not like 'cancelad%'
               and t.emissao < par.ini - par.tol)                                     as ultima_antes
      from par
      join public.contratos k on k.situacao = 'Ativo' and k.vigencia_inicial < par.ini
  ),
  esperados as (
    select c.numero
      from cand c
      cross join par
      join public.contratos k on k.numero = c.numero
     where k.periodicidade_meses <= 1
        or case when par.ciclo = 1 and c.ultima_antes is not null
                then ((extract(year from par.ini) * 12 + extract(month from par.ini))
                    - (extract(year from c.ultima_antes) * 12 + extract(month from c.ultima_antes)))::int >= k.periodicidade_meses
                -- mensal = todo mês; sem NF anterior, trimestral/semestral/anual = mês de aniversário da vigência inicial
                else ((extract(year from par.ini) * 12 + extract(month from par.ini))
                    - (extract(year from k.vigencia_inicial) * 12 + extract(month from k.vigencia_inicial)))::int
                     % greatest(k.periodicidade_meses, 1) = 0 end
  ),
  chaves as (
    select numero from esperados
    union
    select v.numero_contrato from public.assiduidade_validacoes v, par where v.competencia = par.ini
  )
  select k.numero, k.cnpj, coalesce(c.nome_fantasia, c.razao_social), k.dia_faturamento, k.valor_mensal,
         k.periodicidade_meses, k.vendedor,
         case when f.qtd > 0 or v.numero_contrato is not null then 'faturado'
              when iso.id is not null then 'isento'
              when x.id is not null then 'justificado'
              when par.ini > date_trunc('month', par.hj)::date then 'a_faturar'
              when par.ini = date_trunc('month', par.hj)::date and coalesce(k.dia_faturamento, 1) > extract(day from par.hj) then 'a_faturar'
              else 'pendente' end,
         coalesce(f.qtd, v.qtd_nfs::bigint, 0), coalesce(f.ultima_emissao, v.ultima_emissao), coalesce(f.nota_fiscal, v.nota_fiscal),
         coalesce(x.justificativa, case when iso.id is not null then
           'Isenção total aprovada (' || to_char(iso.mes_inicio, 'MM/YYYY') || ' a ' || to_char(iso.mes_fim, 'MM/YYYY') || '): não há faturamento neste mês' end),
         x.id, v.validado_em, v.motivo
    from par
    join chaves ch on true
    join public.contratos k on k.numero = ch.numero
    join public.clientes c on c.cnpj = k.cnpj
    left join lateral (
      select count(*) as qtd, max(t.emissao) as ultima_emissao,
             (array_agg(t.nota_fiscal order by t.emissao desc))[1] as nota_fiscal
        from public.titulos t
       where t.numero_contrato = k.numero
         and lower(trim(t.situacao)) not like 'cancelad%'
         and t.emissao between par.ini - par.tol and par.fim
    ) f on true
    left join public.assiduidade_validacoes v on v.numero_contrato = k.numero and v.competencia = par.ini
    left join lateral (
      select z.id, z.mes_inicio, z.mes_fim
        from public.vw_concessoes z
       where z.situacao in ('aprovada', 'finalizada') and z.pct >= 1
         and par.ini between date_trunc('month', z.mes_inicio)::date and z.mes_fim
         and (z.contrato = k.numero
              or (z.contrato is null and z.cnpj = k.cnpj and (select count(*) from public.contratos k2 where k2.cnpj = k.cnpj) = 1))
       order by z.id
       limit 1
    ) iso on true
    left join public.excecoes_faturamento x
      on x.numero_contrato = k.numero and x.competencia = par.ini and x.tipo = 'FATURAMENTO'
$$;

notify pgrst, 'reload schema';
select public.registrar_versao(134, 'assiduidade_isencao_total_nao_exige_validacao');

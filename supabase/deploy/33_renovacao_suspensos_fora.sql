-- ProFin — atualização 0033 (renovação: contrato suspenso/cancelado sai do pipeline e conta como perda de ganho). Para bancos que JÁ rodaram 0032. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0033 — Renovação: contrato SUSPENSO ou CANCELADO sai do pipeline de renovação.
-- Quando o contrato de uma renovação aberta é suspenso/cancelado (ex.: PORTO RECICLAGEM ANIMAL), ele deixa as colunas do pipeline e vai para uma
-- faixa separada, e passa a contar como PERDA DE GANHO (reajuste que não será realizado). Também some dos alertas de prazo e dos elegíveis do mês.
--   • Perda de ganho: inclui suspenso/cancelado mesmo com ciclo aberto, desde que a renovação não tenha sido concluída.
--   • Resumo do mês, métricas e matriz do fechamento: elegíveis = contratos ativos (ou renovação já concluída).
--   • Alertas de prazo: só contratos ativos.

create or replace function public.fn_renovacao_resumo(p_competencia date default public.hoje())
returns table (
  total int, renovados int, em_andamento int, nao_iniciados int,
  valor_antigo_total numeric, valor_novo_total numeric,
  valor_antigo_renovado numeric, valor_novo_renovado numeric, variacao_renovado numeric, sem_indice int
)
language sql stable security invoker as $$
  select count(*)::int,
         (count(*) filter (where status = 'renovado'))::int,
         (count(*) filter (where status = 'em_andamento'))::int,
         (count(*) filter (where status = 'nao_iniciado'))::int,
         coalesce(sum(valor_antigo), 0), coalesce(sum(valor_novo), 0),
         coalesce(sum(valor_antigo) filter (where status = 'renovado'), 0),
         coalesce(sum(valor_novo)   filter (where status = 'renovado'), 0),
         (sum(valor_novo) filter (where status = 'renovado')) / nullif(sum(valor_antigo) filter (where status = 'renovado'), 0) - 1,
         (count(*) filter (where indice_pendente))::int
    from public.vw_renovacao_pipeline
   where competencia = date_trunc('month', p_competencia)::date
     and (situacao_contrato = 'Ativo' or status = 'renovado')
$$;

create or replace view public.vw_renovacao_perda_ganho with (security_invoker = true) as
select k.numero as numero_contrato, k.cnpj, coalesce(c.nome_fantasia, c.razao_social) as cliente, r.carteira,
       k.situacao as situacao_contrato, k.vigencia_final, date_trunc('month', k.vigencia_final)::date as competencia,
       k.valor_mensal, p.indice, t.taxa,
       case when t.taxa is null then null else round(k.valor_mensal * t.taxa, 2) end         as ganho_perdido,
       case when t.taxa is null then null else round(k.valor_mensal * (1 + t.taxa), 2) end   as valor_novo_potencial,
       (t.taxa is null) as taxa_pendente
  from public.contratos k
  join public.clientes c on c.cnpj = k.cnpj
  left join public.vw_clientes_resumo r on r.cnpj = k.cnpj
  left join public.renovacao_perfil p on p.numero_contrato = k.numero
  cross join lateral (
    select case when p.indice = 'Sem índice' then 0::numeric
                when p.indice is not null then (select i.taxa from public.indices_correcao i where i.indice = p.indice and i.competencia = date_trunc('month', k.vigencia_final)::date)
                else (select avg(i.taxa) from public.indices_correcao i where i.competencia = date_trunc('month', k.vigencia_final)::date) end as taxa
  ) t
 where k.situacao in ('Suspenso', 'Cancelado')
   and k.vigencia_final is not null
   and k.vigencia_final >= to_date(public.param('renovacao_perda_ganho_desde')::int::text, 'YYYYMMDD')
   and not coalesce(p.isento_renovacao, false)
   -- só fica de fora quem já concluiu a renovação do mês (um contrato renovado e suspenso depois não é perda de ganho)
   and not exists (select 1 from public.vw_renovacao_pipeline x where x.numero_contrato = k.numero and x.competencia = date_trunc('month', k.vigencia_final)::date and x.status = 'renovado');

create or replace view public.vw_renovacao_alertas_prazo with (security_invoker = true) as
with base as (
  select v.numero_contrato, v.cnpj, v.cliente, v.carteira, v.modelo_renovacao, v.competencia, v.vigencia_final_original as vigencia_final,
         v.status, v.etapa_atual, v.valor_antigo, v.indice, v.total_obrigatorias, v.total_feitas,
         array(select r.id from public.renovacao_regua r where r.so_aditivo and r.id = any (v.obrigatorias) and not (r.id = any (v.concluidas)) order by r.ordem) as aditivo_pendente
    from public.vw_renovacao_pipeline v
   where v.status <> 'renovado' and v.situacao_contrato = 'Ativo'
  union all
  -- contrato ativo cuja vigência vence no mês (ou já venceu) e que nem teve a renovação aberta
  select k.numero, k.cnpj, coalesce(c.nome_fantasia, c.razao_social), r.carteira, p.modelo_renovacao,
         date_trunc('month', k.vigencia_final)::date, k.vigencia_final, 'nao_aberta', null, k.valor_mensal, p.indice, null::bigint, null::bigint,
         case when p.modelo_renovacao = 'Aditivo' then array(select g.id from public.renovacao_regua g where g.so_aditivo order by g.ordem) else '{}'::text[] end
    from public.contratos k
    join public.clientes c on c.cnpj = k.cnpj
    left join public.vw_clientes_resumo r on r.cnpj = k.cnpj
    left join public.renovacao_perfil p on p.numero_contrato = k.numero
   where k.situacao = 'Ativo' and k.vigencia_final is not null
     and date_trunc('month', k.vigencia_final)::date <= date_trunc('month', public.hoje())::date
     and k.vigencia_final >= to_date(public.param('renovacao_perda_ganho_desde')::int::text, 'YYYYMMDD')
     and not coalesce(p.isento_renovacao, false)
     and not exists (select 1 from public.renovacao_ciclos x where x.numero_contrato = k.numero and x.competencia = date_trunc('month', k.vigencia_final)::date)
)
select b.numero_contrato, b.cnpj, b.cliente, b.carteira, b.modelo_renovacao, (b.modelo_renovacao = 'Aditivo') as precisa_aditivo,
       b.competencia, b.vigencia_final,
       ((b.competencia + interval '1 month')::date - 1)                           as prazo,
       (((b.competencia + interval '1 month')::date - 1) - public.hoje())          as dias_restantes,
       case when ((b.competencia + interval '1 month')::date - 1) < public.hoje()                                              then 'vencido'
            when ((b.competencia + interval '1 month')::date - 1) - public.hoje() <= public.param('renovacao_alerta_critico_dias') then 'critico'
            when ((b.competencia + interval '1 month')::date - 1) - public.hoje() <= public.param('renovacao_alerta_atencao_dias') then 'atencao'
            else 'no_prazo' end                                                    as nivel,
       b.status, g.nome as etapa_atual, b.etapa_atual as etapa_atual_id, b.total_obrigatorias, b.total_feitas,
       b.aditivo_pendente, coalesce(array_length(b.aditivo_pendente, 1), 0) > 0 as aditivo_pendente_sim,
       b.valor_antigo, b.indice
  from base b
  left join public.renovacao_regua g on g.id = b.etapa_atual;

create or replace function public.fn_renovacao_metricas(p_ano int default extract(year from public.hoje())::int) returns jsonb
language sql stable as $$
  with a as (
    select make_date(p_ano, 1, 1) as ini, make_date(p_ano, 12, 31) as fim,
           date_trunc('month', public.hoje())::date as atual,
           case when p_ano < extract(year from public.hoje())::int then 12
                when p_ano > extract(year from public.hoje())::int then 0
                else extract(month from public.hoje())::int end as meses
  ),
  c as (select v.* from public.vw_renovacao_pipeline v, a where v.competencia between a.ini and least(a.fim, a.atual) and (v.situacao_contrato = 'Ativo' or v.status = 'renovado')),
  mm as (
    select date_trunc('month', c.competencia)::date as m,
           count(*)::int as eleg,
           (count(*) filter (where c.status = 'renovado'))::int as renov,
           coalesce(sum(c.valor_antigo) filter (where c.status = 'renovado'), 0) as antigo,
           coalesce(sum(c.valor_novo)   filter (where c.status = 'renovado'), 0) as novo,
           avg(c.reajuste_pct) filter (where c.status = 'renovado' and c.reajuste_pct is not null) as taxa_media
      from c group by 1
  ),
  tot as (
    select coalesce(sum(eleg), 0)::int as eleg, coalesce(sum(renov), 0)::int as renov,
           coalesce(sum(antigo), 0) as antigo, coalesce(sum(novo), 0) as novo
      from mm
  ),
  tx as (
    select avg(c.reajuste_pct) filter (where c.status = 'renovado' and c.reajuste_pct is not null) as simples from c
  ),
  nr as (
    select count(*)::int as qtd, count(distinct v.cnpj)::int as clientes,
           (count(*) filter (where v.situacao_contrato = 'Suspenso'))::int as suspensos,
           (count(*) filter (where v.situacao_contrato = 'Cancelado'))::int as cancelados,
           coalesce(sum(v.valor_mensal), 0) as valor_mensal, coalesce(sum(v.ganho_perdido), 0) as ganho_perdido
      from public.vw_renovacao_perda_ganho v, a where v.competencia between a.ini and least(a.fim, a.atual)
  ),
  iso as (
    select count(*)::int as qtd, count(distinct i.cnpj)::int as clientes, coalesce(sum(i.valor_mensal), 0) as valor_mensal from public.vw_renovacao_isentos i
  ),
  pm as (
    select date_trunc('month', v.competencia)::date as m, count(*)::int as qtd, coalesce(sum(v.ganho_perdido), 0) as ganho
      from public.vw_renovacao_perda_ganho v, a where v.competencia between a.ini and least(a.fim, a.atual) group by 1
  ),
  meses as (select (a.ini + (g || ' months')::interval)::date as m from a, generate_series(0, 11) g)
  select jsonb_build_object(
    'ano', p_ano,
    'meta_valor_total', public.param('renovacao_meta_valor_total'),
    'meta_mensal', public.param('renovacao_meta_reajuste'),
    'meta_acumulada', round(public.param('renovacao_meta_reajuste') * (select meses from a), 2),
    'elegiveis', tot.eleg, 'renovados', tot.renov,
    'taxa_renovacao', case when tot.eleg > 0 then round(tot.renov::numeric / tot.eleg, 6) end,
    'media_renovados_mes', case when (select meses from a) > 0 then round(tot.renov::numeric / (select meses from a), 2) end,
    'media_elegiveis_mes',  case when (select meses from a) > 0 then round(tot.eleg::numeric / (select meses from a), 2) end,
    'valor_antigo_renovado', round(tot.antigo, 2), 'valor_novo_renovado', round(tot.novo, 2),
    'reajuste_realizado', round(tot.novo - tot.antigo, 2),
    'pct_meta_valor_total', case when public.param('renovacao_meta_valor_total') > 0 then round((tot.novo - tot.antigo) / public.param('renovacao_meta_valor_total'), 6) end,
    'pct_meta_acumulada', case when public.param('renovacao_meta_reajuste') * (select meses from a) > 0
                               then round((tot.novo - tot.antigo) / (public.param('renovacao_meta_reajuste') * (select meses from a)), 6) end,
    'taxa_media_aplicada', (select round(simples, 6) from tx),
    'taxa_media_ponderada', case when tot.antigo > 0 then round((tot.novo - tot.antigo) / tot.antigo, 6) end,
    'nao_renovados', (select jsonb_build_object('qtd', qtd, 'clientes', clientes, 'suspensos', suspensos, 'cancelados', cancelados,
                                                'valor_mensal', round(valor_mensal, 2), 'ganho_perdido', round(ganho_perdido, 2)) from nr),
    'isentos', (select jsonb_build_object('qtd', qtd, 'clientes', clientes, 'valor_mensal', round(valor_mensal, 2)) from iso),
    'por_mes', (select jsonb_agg(jsonb_build_object(
                  'competencia', meses.m,
                  'elegiveis', coalesce(mm.eleg, 0), 'renovados', coalesce(mm.renov, 0),
                  'taxa_renovacao', case when coalesce(mm.eleg, 0) > 0 then round(mm.renov::numeric / mm.eleg, 6) end,
                  'valor_antigo', round(coalesce(mm.antigo, 0), 2), 'valor_novo', round(coalesce(mm.novo, 0), 2),
                  'reajuste', round(coalesce(mm.novo, 0) - coalesce(mm.antigo, 0), 2),
                  'taxa_media', case when mm.taxa_media is not null then round(mm.taxa_media, 6) end,
                  'nao_renovados', coalesce(pm.qtd, 0), 'perda_ganho', round(coalesce(pm.ganho, 0), 2),
                  'futuro', meses.m > (select atual from a)) order by meses.m)
                from meses left join mm on mm.m = meses.m left join pm on pm.m = meses.m)
  )
  from tot
$$;

revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;

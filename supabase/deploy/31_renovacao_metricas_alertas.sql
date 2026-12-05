-- ProFin — atualização 0031 (renovação: métricas, isentos de renovação e alertas de prazo). Para bancos que JÁ rodaram 0030. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0031 — Renovação de contratos: MÉTRICAS, ISENTOS de renovação e ALERTAS DE PRAZO.
--
-- Métricas (fn_renovacao_metricas, por ano, até o mês atual):
--   • meta de valor total: meta anual de reajuste (parâmetro renovacao_meta_valor_total) e o realizado; também a meta acumulada até o mês
--     (meta mensal renovacao_meta_reajuste × meses decorridos);
--   • média geral: contratos renovados por mês e taxa de renovação (renovados ÷ elegíveis);
--   • taxa média aplicada: média simples das taxas de reajuste dos renovados e a ponderada pelo valor;
--   • clientes NÃO renovados (suspensos ou cancelados que venceriam no período): contratos, clientes, valor mensal e perda de ganho;
--   • clientes ISENTOS de renovação: contratos marcados no perfil como isentos (não abrem ciclo, não entram em perda de ganho nem em alertas).
-- Alertas de prazo (vw_renovacao_alertas_prazo): a renovação precisa estar concluída até o ÚLTIMO DIA do mês da vigência.
--   Nível: vencido (prazo passou), crítico (até 7 dias), atenção (até 15 dias) ou no prazo. Contratos do modelo ADITIVO destacam as etapas
--   do aditivo que ainda faltam (montar e enviar para assinatura). Contrato ativo cuja vigência vence no mês e que nem teve a renovação
--   aberta também alerta ("não aberta").

alter table public.renovacao_perfil add column if not exists isento_renovacao boolean not null default false;

insert into public.parametros (chave, valor, descricao, grupo, vigente_desde) values
  ('renovacao_meta_valor_total',   36000, 'Renovação: meta anual de valor total de reajuste realizado (R$)', 'renovacao', date '2000-01-01'),
  ('renovacao_alerta_critico_dias',    7, 'Renovação: alerta crítico quando faltam até estes dias para o fim do mês da vigência', 'renovacao', date '2000-01-01'),
  ('renovacao_alerta_atencao_dias',   15, 'Renovação: alerta de atenção quando faltam até estes dias para o fim do mês da vigência', 'renovacao', date '2000-01-01')
on conflict do nothing;

-- Isentos não abrem ciclo de renovação.
create or replace function public.abrir_ciclos_renovacao(p_competencia date) returns int
language plpgsql security definer set search_path = public as $$
declare
  v_comp date := date_trunc('month', p_competencia)::date;
  n int;
begin
  if auth.uid() is not null and not public.has_role('admin', 'analista') then
    raise exception 'Sem permissão para abrir ciclos de renovação.' using errcode = '42501';
  end if;
  insert into public.renovacao_ciclos (numero_contrato, competencia, vigencia_final_original, valor_antigo, indice, tipo_pagamento, modelo_renovacao)
  select k.numero, v_comp, k.vigencia_final, k.valor_mensal, p.indice, p.tipo_pagamento, p.modelo_renovacao
    from public.contratos k
    left join public.renovacao_perfil p on p.numero_contrato = k.numero
   where k.situacao = 'Ativo' and k.vigencia_final is not null and date_trunc('month', k.vigencia_final)::date = v_comp
     and not coalesce(p.isento_renovacao, false)
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

-- Perda de ganho (0030): isentos ficam de fora.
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
   and not exists (select 1 from public.renovacao_ciclos x where x.numero_contrato = k.numero and x.competencia = date_trunc('month', k.vigencia_final)::date);

-- Contratos/clientes isentos de renovação.
create or replace view public.vw_renovacao_isentos with (security_invoker = true) as
select k.numero as numero_contrato, k.cnpj, coalesce(c.nome_fantasia, c.razao_social) as cliente, r.carteira,
       k.situacao as situacao_contrato, k.vigencia_final, k.valor_mensal, p.observacoes
  from public.renovacao_perfil p
  join public.contratos k on k.numero = p.numero_contrato
  join public.clientes c on c.cnpj = k.cnpj
  left join public.vw_clientes_resumo r on r.cnpj = k.cnpj
 where p.isento_renovacao;

-- Métricas do ano (até o mês atual).
create or replace function public.fn_renovacao_metricas(p_ano int default extract(year from public.hoje())::int) returns jsonb
language sql stable as $$
  with a as (
    select make_date(p_ano, 1, 1) as ini, make_date(p_ano, 12, 31) as fim,
           date_trunc('month', public.hoje())::date as atual,
           case when p_ano < extract(year from public.hoje())::int then 12
                when p_ano > extract(year from public.hoje())::int then 0
                else extract(month from public.hoje())::int end as meses
  ),
  c as (select v.* from public.vw_renovacao_pipeline v, a where v.competencia between a.ini and least(a.fim, a.atual)),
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

-- Alertas de prazo: a renovação tem de estar concluída até o último dia do mês da vigência.
create or replace view public.vw_renovacao_alertas_prazo with (security_invoker = true) as
with base as (
  select v.numero_contrato, v.cnpj, v.cliente, v.carteira, v.modelo_renovacao, v.competencia, v.vigencia_final_original as vigencia_final,
         v.status, v.etapa_atual, v.valor_antigo, v.indice, v.total_obrigatorias, v.total_feitas,
         array(select r.id from public.renovacao_regua r where r.so_aditivo and r.id = any (v.obrigatorias) and not (r.id = any (v.concluidas)) order by r.ordem) as aditivo_pendente
    from public.vw_renovacao_pipeline v
   where v.status <> 'renovado'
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

revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;

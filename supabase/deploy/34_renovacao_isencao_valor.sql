-- ProFin — atualização 0034 (renovação: isenção de valor por ticket, renova só o período e o valor permanece). Para bancos que JÁ rodaram 0033. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0034 — Renovação: ISENÇÃO DE VALOR DE RENOVAÇÃO por ticket.
-- Em cada renovação (ticket) há um botão para isentar o valor: o contrato é renovado SÓ no período e o valor permanece o mesmo (sem reajuste).
--   • valor novo = valor atual; reajuste 0%; o índice deixa de ser obrigatório para aquele ticket;
--   • só pode ser marcado/desmarcado antes de a etapa "Atualização de valores no Omie" ser concluída (depois o valor já está congelado);
--   • nas métricas, a renovação isenta conta como renovada, fica fora da taxa média aplicada e aparece em "isenções de valor"
--     (com o reajuste que deixou de ser realizado).

alter table public.renovacao_ciclos add column if not exists isento_reajuste boolean not null default false;

create or replace function public.trg_ciclo_isencao() returns trigger
language plpgsql as $$
begin
  if new.isento_reajuste is distinct from old.isento_reajuste and old.valor_novo_aplicado is not null then
    raise exception 'O valor já foi atualizado no Omie: reabra a etapa "Atualização de valores no Omie" antes de mudar a isenção de valor.';
  end if;
  if new.isento_reajuste then new.valor_novo_manual := null; end if;
  return new;
end $$;
drop trigger if exists trg_ciclos_isencao on public.renovacao_ciclos;
create trigger trg_ciclos_isencao before update on public.renovacao_ciclos for each row execute function public.trg_ciclo_isencao();

drop view if exists public.vw_renovacao_pipeline cascade;
create view public.vw_renovacao_pipeline with (security_invoker = true) as
select y.*,
       case when y.valor_novo is null or y.valor_antigo = 0 then null else y.valor_novo / y.valor_antigo - 1 end as reajuste_pct,
       case when y.valor_novo is null then null else y.valor_novo - y.valor_antigo end                           as ganho,
       -- Dicas: o Omie já reflete a renovação (detectado na última importação de contratos)
       (y.omie_vigencia_final > y.vigencia_final_original)                                                       as omie_vigencia_atualizada,
       (y.valor_novo is not null and y.omie_valor_mensal <> y.valor_antigo and abs(y.omie_valor_mensal - y.valor_novo) < 0.01) as omie_valor_atualizado
  from (
    select b.*,
           case when b.isento_reajuste then b.valor_antigo   -- isenção de valor: renova só o período, o valor permanece
                  else coalesce(b.valor_novo_manual, b.valor_novo_aplicado,
             case when b.indice is null then null
                  when b.indice = 'Sem índice' then b.valor_antigo
                  when b.taxa is null then null
                  else round(b.valor_antigo * (1 + b.taxa), 2) end) end as valor_novo
      from (
        select c.numero_contrato, c.competencia, c.vigencia_final_original,
               k.cnpj, coalesce(cl.nome_fantasia, cl.razao_social) as cliente, r.carteira, k.situacao as situacao_contrato, k.vendedor,
               k.valor_mensal as omie_valor_mensal, k.vigencia_final as omie_vigencia_final,
               c.vigencia_final_original - public.hoje() as dias_para_vencer,
               c.valor_antigo, c.indice, c.tipo_pagamento, c.modelo_renovacao,
               c.isento_reajuste, c.nova_vigencia, c.observacoes, c.cx_comunicacao, c.cx_alterou_indice, c.cx_alterou_vencimento,
               c.valor_novo_manual, c.valor_novo_aplicado,
               case when c.indice = 'Sem índice' or c.isento_reajuste then 0 else coalesce(c.taxa_aplicada, i.taxa) end as taxa,
               (c.indice is null and not c.isento_reajuste) as indice_pendente,
               (not c.isento_reajuste and c.indice is not null and c.indice <> 'Sem índice' and i.taxa is null and c.taxa_aplicada is null
                  and c.valor_novo_manual is null and c.valor_novo_aplicado is null)              as taxa_pendente,
               (c.tipo_pagamento is null or c.modelo_renovacao is null or (c.indice is null and not c.isento_reajuste))       as perfil_incompleto,
               p.obrigatorias, p.concluidas, p.etapa_atual, p.etapa_atual_ordem, p.total_obrigatorias, p.total_feitas,
               case when p.total_obrigatorias > 0 and p.total_feitas = p.total_obrigatorias then 'renovado'
                    when p.qtd_marcadas = 0 then 'nao_iniciado'
                    else 'em_andamento' end                                                       as status,
               p.ultima_em, p.ultima_por, u.nome as ultima_por_nome
          from public.renovacao_ciclos c
          join public.contratos k on k.numero = c.numero_contrato
          join public.clientes cl on cl.cnpj = k.cnpj
          left join public.vw_clientes_resumo r on r.cnpj = k.cnpj
          left join public.indices_correcao i on i.indice = c.indice and i.competencia = c.competencia
          cross join lateral (
            select coalesce(array_agg(g.id order by g.ordem) filter (where g.req), '{}')              as obrigatorias,
                   coalesce(array_agg(g.id order by g.ordem) filter (where g.req and g.done), '{}')    as concluidas,
                   (array_agg(g.id order by g.ordem) filter (where g.req and not g.done))[1]           as etapa_atual,
                   (array_agg(g.ordem order by g.ordem) filter (where g.req and not g.done))[1]        as etapa_atual_ordem,
                   count(*) filter (where g.req)                                                       as total_obrigatorias,
                   count(*) filter (where g.req and g.done)                                            as total_feitas,
                   count(*) filter (where g.done)                                                      as qtd_marcadas,
                   max(g.feita_em)                                                                     as ultima_em,
                   (array_agg(g.feita_por order by g.feita_em desc) filter (where g.done))[1]          as ultima_por
              from (
                select rg.id, rg.ordem,
                       (not rg.so_aditivo or c.modelo_renovacao = 'Aditivo') as req,
                       (f.etapa is not null) as done, f.feita_em, f.feita_por
                  from public.renovacao_regua rg
                  left join public.renovacao_etapas_feitas f
                         on f.numero_contrato = c.numero_contrato and f.competencia = c.competencia and f.etapa = rg.id
              ) g
          ) p
          left join public.profiles u on u.id = p.ultima_por
      ) b
  ) y;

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
           avg(c.reajuste_pct) filter (where c.status = 'renovado' and c.reajuste_pct is not null and not c.isento_reajuste) as taxa_media,
           coalesce(sum(c.valor_antigo) filter (where c.status = 'renovado' and not c.isento_reajuste), 0) as antigo_r,
           coalesce(sum(c.valor_novo)   filter (where c.status = 'renovado' and not c.isento_reajuste), 0) as novo_r
      from c group by 1
  ),
  tot as (
    select coalesce(sum(eleg), 0)::int as eleg, coalesce(sum(renov), 0)::int as renov,
           coalesce(sum(antigo), 0) as antigo, coalesce(sum(novo), 0) as novo,
           coalesce(sum(antigo_r), 0) as antigo_r, coalesce(sum(novo_r), 0) as novo_r
      from mm
  ),
  tx as (
    select avg(c.reajuste_pct) filter (where c.status = 'renovado' and c.reajuste_pct is not null and not c.isento_reajuste) as simples from c
  ),
  nr as (
    select count(*)::int as qtd, count(distinct v.cnpj)::int as clientes,
           (count(*) filter (where v.situacao_contrato = 'Suspenso'))::int as suspensos,
           (count(*) filter (where v.situacao_contrato = 'Cancelado'))::int as cancelados,
           coalesce(sum(v.valor_mensal), 0) as valor_mensal, coalesce(sum(v.ganho_perdido), 0) as ganho_perdido
      from public.vw_renovacao_perda_ganho v, a where v.competencia between a.ini and least(a.fim, a.atual)
  ),
  isv as (
    select count(*)::int as qtd, coalesce(sum(c.valor_antigo), 0) as vm, coalesce(sum(c.valor_antigo * coalesce(i.taxa, 0)), 0) as ganho
      from c left join public.indices_correcao i on i.indice = c.indice and i.competencia = c.competencia
     where c.isento_reajuste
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
    'taxa_media_ponderada', case when tot.antigo_r > 0 then round((tot.novo_r - tot.antigo_r) / tot.antigo_r, 6) end,
    'isencoes_valor', (select jsonb_build_object('qtd', qtd, 'valor_mensal', round(vm, 2), 'ganho_nao_realizado', round(ganho, 2)) from isv),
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

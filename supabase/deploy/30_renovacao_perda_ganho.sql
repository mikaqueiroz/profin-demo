-- ProFin — atualização 0030 (renovação: perda de ganho dos contratos suspensos e cancelados que poderiam ser renovados no mês). Para bancos que JÁ rodaram 0029. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0030 — Renovação de contratos: PERDA DE GANHO.
--
-- Contrato SUSPENSO ou CANCELADO cuja vigência vence no mês é um contrato que poderia ser renovado e reajustado, mas não será:
-- o reajuste que ele renderia é contabilizado como "perda de ganho".
--   • Ganho perdido = valor mensal do contrato × taxa do índice do mês da vigência (índice do perfil do contrato; sem perfil, a média dos
--     índices cadastrados no mês; "Sem índice" = 0). Sem taxa cadastrada no mês, o contrato entra na contagem mas o valor fica pendente.
--   • Não entra quem já tem ciclo de renovação aberto no mês (já está no pipeline) nem vigência anterior ao parâmetro renovacao_perda_ganho_desde (2026).
--   • Os contratos ATIVOS que vencem no mês continuam sendo os "elegíveis" do pipeline; a perda de ganho é à parte.
-- A matriz do fechamento ganha o bloco perda_ganho por mês.

insert into public.parametros (chave, valor, descricao, grupo, vigente_desde) values
  ('renovacao_perda_ganho_desde', 20260101, 'Renovação: contratos suspensos/cancelados com vigência a partir desta data (AAAAMMDD) entram na perda de ganho', 'renovacao', date '2000-01-01')
on conflict do nothing;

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
   and not exists (select 1 from public.renovacao_ciclos x where x.numero_contrato = k.numero and x.competencia = date_trunc('month', k.vigencia_final)::date);

create or replace function public.fn_renovacao_perda_ganho(p_competencia date default public.hoje())
returns table (qtd int, valor_mensal numeric, ganho_perdido numeric, sem_taxa int)
language sql stable as $$
  select count(*)::int, coalesce(sum(v.valor_mensal), 0), coalesce(sum(v.ganho_perdido), 0), (count(*) filter (where v.taxa_pendente))::int
    from public.vw_renovacao_perda_ganho v
   where v.competencia = date_trunc('month', p_competencia)::date
$$;

create or replace function public.fn_fechamento_matriz(p_ate date default public.hoje(), p_meses int default 20) returns jsonb
language sql stable as $$
  with p as (select date_trunc('month', p_ate)::date as ate, greatest(least(p_meses, 36), 1) as n),
  f as (
    select c.competencia as m, public.fn_fechamento_fonte(c.competencia, c.indicadores) as j
      from p, public.fn_fechamento_calculo((p.ate - ((p.n + 10) * interval '1 month'))::date, p.ate) c
  ),
  g as (
    select m, j,
           sum((j ->> 'previsao_recebimento')::numeric) over (order by m rows between 11 preceding and current row) as prev12,
           count(*) over (order by m rows between 11 preceding and current row) as n12
      from f
  )
  select coalesce(jsonb_agg(
    g.j || jsonb_build_object(
      'previsao_12m', case when g.n12 = 12 then round(g.prev12, 2) end,
      'pct_anual',    case when g.n12 = 12 and g.prev12 > 0 then round((g.j ->> 'saldo_inadimplencia_acumulado')::numeric / g.prev12, 6) end,
      'pct_acima_30', (select case when sum((x ->> 'valor')::numeric) > 0
                                   then round(sum((x ->> 'valor')::numeric) filter (where t.ord >= 5) / sum((x ->> 'valor')::numeric), 6) end
                         from jsonb_array_elements(g.j -> 'atraso_faixas') with ordinality as t(x, ord)),
      'metas', jsonb_build_object('anual', public.param('meta_pct_anual'), 'mensal', public.param('meta_pct_mensal'),
                                  'taxa', public.param('meta_pct_taxa'), 'margem', public.param('meta_alerta_margem')),
      'semaforo', case when g.j ->> 'fonte' = 'parcial' then '{}'::jsonb else jsonb_build_object(
          'pct_anual',                 public.fn_semaforo_meta(case when g.n12 = 12 and g.prev12 > 0 then (g.j ->> 'saldo_inadimplencia_acumulado')::numeric / g.prev12 end, public.param('meta_pct_anual'), public.param('meta_alerta_margem')),
          'pct_inadimplencia_mes',     public.fn_semaforo_meta((g.j ->> 'pct_inadimplencia_mes')::numeric, public.param('meta_pct_mensal'), public.param('meta_alerta_margem')),
          'taxa_inadimplencia',        public.fn_semaforo_meta((g.j ->> 'taxa_inadimplencia')::numeric, public.param('meta_pct_taxa'), public.param('meta_alerta_margem')),
          'taxa_inadimplencia_sem_rj', public.fn_semaforo_meta((g.j ->> 'taxa_inadimplencia_sem_rj')::numeric, public.param('meta_pct_taxa'), public.param('meta_alerta_margem'))) end,
      'indices',      coalesce((select jsonb_object_agg(i.indice, i.taxa) from public.indices_correcao i where i.competencia = g.m), '{}'::jsonb),
      'renovacao',    (select case when r.total > 0 then jsonb_build_object(
                                 'elegiveis', r.total, 'renovados', r.renovados,
                                 'taxa', round(r.renovados::numeric / r.total, 6),
                                 'valor_original', round(r.valor_antigo_renovado, 2), 'valor_novo', round(r.valor_novo_renovado, 2),
                                 'reajuste', round(r.valor_novo_renovado - r.valor_antigo_renovado, 2),
                                 'meta', public.param('renovacao_meta_reajuste'),
                                 'linha_meta', round((r.valor_novo_renovado - r.valor_antigo_renovado) / nullif(public.param('renovacao_meta_reajuste'), 0), 6)) end
                         from public.fn_renovacao_resumo(g.m) r),
      'perda_ganho',  (select jsonb_build_object('qtd', x.qtd, 'valor_mensal', round(x.valor_mensal, 2), 'ganho', round(x.ganho_perdido, 2), 'sem_taxa', x.sem_taxa)
                         from public.fn_renovacao_perda_ganho(g.m) x)
    ) || case when g.j ->> 'fonte' = 'parcial' then jsonb_build_object(
          'previsao_12m', null, 'pct_anual', null, 'pct_recebimento', null, 'pct_recebimento_atraso', null, 'pct_inadimplencia_mes', null,
          'taxa_inadimplencia', null, 'taxa_inadimplencia_sem_rj', null, 'pct_acima_30', null) else '{}'::jsonb end order by g.m), '[]'::jsonb)
    from g, p
   where g.m > p.ate - (p.n * interval '1 month')
$$;

revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;

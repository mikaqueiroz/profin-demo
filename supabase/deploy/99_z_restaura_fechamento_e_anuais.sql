-- ProFin — atualização 0124 + 0125 (restaura as funções do fechamento e permite tirar dos anuais o contrato que passou a mensal). Para bancos que JÁ rodaram 0123. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0124 — Restaura as funções do fechamento que a produção estava usando em versão antiga.
-- Na produção, fn_fechamento_indicadores não chamava fn_fechamento_calculo (versão da 0024 no lugar do wrapper da 0025): o fechamento ignorava as correções do cálculo
-- (RJ por cliente, regra do vencido) e o “Atualizar indicadores corrigidos” não mudava a Recuperação Judicial nem a taxa sem RJ.
-- Recria as versões vigentes de fn_fechamento_indicadores, fn_fechamento_fonte, fn_fechamento_mes, fn_fechamento_serie e fn_fechamento_matriz.
-- Pode ser rodado de novo sem erro.

-- Indicadores de um mês, calculados agora.
create or replace function public.fn_fechamento_indicadores(p_competencia date default public.hoje()) returns jsonb
language sql stable as $$
  select c.indicadores from public.fn_fechamento_calculo(p_competencia, p_competencia) c
   where c.competencia = date_trunc('month', p_competencia)::date
$$;

-- O que vale para a competência: o fechamento gravado ou o cálculo, com a "fonte" do número.
create or replace function public.fn_fechamento_fonte(p_competencia date, p_calculado jsonb) returns jsonb
language sql stable as $$
  select case
           when si.indicadores -> 'fechamento' is not null then (si.indicadores -> 'fechamento') || jsonb_build_object('fonte', 'fechado')
           else p_calculado || jsonb_build_object('fonte',
                  case when si.competencia is not null                                         then 'fechado_sem_detalhe'
                       when date_trunc('month', p_competencia)::date = date_trunc('month', public.hoje())::date then 'parcial'
                       else 'reconstruido' end)
         end
    from (select 1) x
    left join public.snapshot_indicadores si on si.competencia = date_trunc('month', p_competencia)::date
$$;

create or replace function public.fn_fechamento_mes(p_competencia date default public.hoje()) returns jsonb
language sql stable as $$
  select public.fn_fechamento_fonte(p_competencia, public.fn_fechamento_indicadores(p_competencia))
$$;

-- Série dos últimos p_meses (do mais antigo ao mais recente) terminando em p_ate.
create or replace function public.fn_fechamento_serie(p_ate date default public.hoje(), p_meses int default 12) returns jsonb
language sql stable as $$
  select coalesce(jsonb_agg(public.fn_fechamento_fonte(c.competencia, c.indicadores) order by c.competencia), '[]'::jsonb)
    from public.fn_fechamento_calculo(
           (date_trunc('month', p_ate) - (greatest(least(p_meses, 36), 1) - 1) * interval '1 month')::date, p_ate) c
$$;

-- Matriz no formato da planilha (versão da 0042: mês fechado vale o que foi gravado)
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
      'previsao_12m', coalesce((g.j ->> 'previsao_12m')::numeric, case when g.n12 = 12 then round(g.prev12, 2) end),
      'pct_anual',    coalesce((g.j ->> 'pct_anual')::numeric, case when g.n12 = 12 and g.prev12 > 0 then round((g.j ->> 'saldo_inadimplencia_acumulado')::numeric / g.prev12, 6) end),
      'pct_acima_30', (select case when sum((x ->> 'valor')::numeric) > 0
                                   then round(sum((x ->> 'valor')::numeric) filter (where t.ord >= 5) / sum((x ->> 'valor')::numeric), 6) end
                         from jsonb_array_elements(g.j -> 'atraso_faixas') with ordinality as t(x, ord)),
      'metas', jsonb_build_object('anual', public.param('meta_pct_anual'), 'mensal', public.param('meta_pct_mensal'),
                                  'taxa', public.param('meta_pct_taxa'), 'margem', public.param('meta_alerta_margem')),
      'semaforo', case when g.j ->> 'fonte' = 'parcial' then '{}'::jsonb else jsonb_build_object(
          'pct_anual',                 public.fn_semaforo_meta(coalesce((g.j ->> 'pct_anual')::numeric, case when g.n12 = 12 and g.prev12 > 0 then (g.j ->> 'saldo_inadimplencia_acumulado')::numeric / g.prev12 end), public.param('meta_pct_anual'), public.param('meta_alerta_margem')),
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

grant execute on function public.fn_fechamento_indicadores(date) to authenticated;
grant execute on function public.fn_fechamento_fonte(date, jsonb) to authenticated;
grant execute on function public.fn_fechamento_mes(date) to authenticated;
grant execute on function public.fn_fechamento_serie(date, int) to authenticated;
grant execute on function public.fn_fechamento_matriz(date, int) to authenticated;

notify pgrst, 'reload schema';
select public.registrar_versao(124, 'restaura_funcoes_do_fechamento');

-- ProFin 0125 — Contrato que deixou de ser anual e passou a mensal sai de Contratos anuais.
-- Antes não havia como tirar: a sincronização só inclui e atualiza, e todo contrato que está em anuais_contratos é cobrado como anual (fora do mês de faturamento não cobra).
--   • anuais_removidos: guarda o contrato retirado (linha, condições, unidades, placas e faturamentos em jsonb), quem tirou, quando e o motivo — nada se perde;
--   • anuais_remover_contrato(contrato, motivo): arquiva e remove de Contratos anuais; o contrato volta a ser calculado como mensal no próximo cálculo do faturamento;
--   • anuais_restaurar_contrato(contrato): desfaz (devolve o contrato anual com as condições, unidades, placas e faturamentos que tinha);
--   • anuais_sincronizar: não recoloca nos anuais o contrato que foi retirado, mesmo que o Omie ainda o mostre com periodicidade maior que 1.
-- Pode ser rodado de novo sem erro.

create table if not exists public.anuais_removidos (
  contrato    text primary key,
  dados       jsonb not null,
  motivo      text,
  removido_por uuid default auth.uid(),
  removido_em timestamptz not null default now()
);
alter table public.anuais_removidos enable row level security;
drop policy if exists anuais_removidos_ler on public.anuais_removidos;
create policy anuais_removidos_ler on public.anuais_removidos for select to authenticated using (true);
grant select on public.anuais_removidos to authenticated;

create or replace function public.anuais_remover_contrato(p_contrato text, p_motivo text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_dados jsonb; v_per int;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para alterar os contratos anuais.' using errcode = '42501'; end if;
  select jsonb_build_object('contrato', to_jsonb(a),
           'condicoes',    coalesce((select jsonb_agg(to_jsonb(x)) from public.anuais_condicoes x where x.contrato = a.contrato), '[]'::jsonb),
           'unidades',     coalesce((select jsonb_agg(to_jsonb(x)) from public.anuais_unidades x where x.contrato = a.contrato), '[]'::jsonb),
           'placas',       coalesce((select jsonb_agg(to_jsonb(x)) from public.anuais_placas x where x.contrato = a.contrato), '[]'::jsonb),
           'faturamentos', coalesce((select jsonb_agg(to_jsonb(x)) from public.anuais_faturamentos x where x.contrato = a.contrato), '[]'::jsonb))
    into v_dados from public.anuais_contratos a where a.contrato = p_contrato;
  if v_dados is null then raise exception 'O contrato % não está em Contratos anuais.', p_contrato; end if;
  insert into public.anuais_removidos (contrato, dados, motivo) values (p_contrato, v_dados, coalesce(nullif(trim(p_motivo), ''), 'Deixou de ser anual (passou a mensal)'))
  on conflict (contrato) do update set dados = excluded.dados, motivo = excluded.motivo, removido_por = auth.uid(), removido_em = now();
  delete from public.anuais_contratos where contrato = p_contrato;
  select c.periodicidade_meses into v_per from public.contratos c where c.numero = p_contrato;
  return jsonb_build_object('contrato', p_contrato, 'periodicidade_omie', v_per, 'ainda_anual_no_omie', coalesce(v_per, 1) > 1);
end $$;

create or replace function public.anuais_restaurar_contrato(p_contrato text) returns void
language plpgsql security definer set search_path = public as $$
declare v_dados jsonb;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para alterar os contratos anuais.' using errcode = '42501'; end if;
  select r.dados into v_dados from public.anuais_removidos r where r.contrato = p_contrato;
  if v_dados is null then raise exception 'O contrato % não foi retirado dos anuais.', p_contrato; end if;
  insert into public.anuais_contratos select * from jsonb_populate_record(null::public.anuais_contratos, v_dados -> 'contrato') on conflict (contrato) do nothing;
  insert into public.anuais_condicoes select * from jsonb_populate_recordset(null::public.anuais_condicoes, v_dados -> 'condicoes') on conflict do nothing;
  insert into public.anuais_unidades select * from jsonb_populate_recordset(null::public.anuais_unidades, v_dados -> 'unidades') on conflict do nothing;
  insert into public.anuais_placas select * from jsonb_populate_recordset(null::public.anuais_placas, v_dados -> 'placas') on conflict do nothing;
  insert into public.anuais_faturamentos select * from jsonb_populate_recordset(null::public.anuais_faturamentos, v_dados -> 'faturamentos') on conflict do nothing;
  delete from public.anuais_removidos where contrato = p_contrato;
end $$;

create or replace function public.anuais_sincronizar() returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_novos int := 0; v_unid int := 0; v_cond int := 0; v_atual int := 0;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para atualizar os contratos anuais.' using errcode = '42501'; end if;

  with k as (
    select c.numero, coalesce(cl.nome_fantasia, cl.razao_social) as cliente, c.situacao, c.periodicidade_meses as per, c.valor_mensal, c.tipo_faturamento, c.vendedor,
           case when c.vigencia_inicial is null then null else (select array_agg(distinct m order by m) from (
                select ((extract(month from c.vigencia_inicial)::int - 1 + g * c.periodicidade_meses) % 12) + 1 as m from generate_series(0, 11) g where g * c.periodicidade_meses < 12) x) end as meses,
           (select min(i.cod_empresa) from public.fat_itens i where i.contrato = c.numero and i.cod_empresa is not null) as emp
      from public.contratos c left join public.clientes cl on cl.cnpj = c.cnpj
     where c.periodicidade_meses > 1
       and not exists (select 1 from public.anuais_removidos r where r.contrato = c.numero)),   -- contrato que deixou de ser anual não volta sozinho
  ins as (
    insert into public.anuais_contratos (contrato, cliente, cod_empresa, situacao, meses_faturamento, periodicidade_meses, valor_total, tipo_faturamento, vendedor, origem)
    select k.numero, k.cliente, k.emp, k.situacao, k.meses, least(k.per, 12), nullif(k.valor_mensal, 0), k.tipo_faturamento, k.vendedor, 'importacao' from k
    on conflict (contrato) do nothing
    returning contrato)
  select count(*) into v_novos from ins;

  -- contratos já existentes: acompanham o Omie na situação, tipo e vendedor; completam só o que está vazio
  update public.anuais_contratos a
     set situacao = c.situacao, tipo_faturamento = coalesce(c.tipo_faturamento, a.tipo_faturamento), vendedor = coalesce(c.vendedor, a.vendedor),
         cliente = coalesce(a.cliente, coalesce(cl.nome_fantasia, cl.razao_social)),
         valor_total = coalesce(a.valor_total, nullif(c.valor_mensal, 0)),
         updated_at = now()
    from public.contratos c left join public.clientes cl on cl.cnpj = c.cnpj
   where c.numero = a.contrato and a.origem = 'importacao'
     and (a.situacao is distinct from c.situacao or a.tipo_faturamento is distinct from coalesce(c.tipo_faturamento, a.tipo_faturamento) or a.vendedor is distinct from coalesce(c.vendedor, a.vendedor)
          or a.cliente is null or (a.valor_total is null and c.valor_mensal > 0));
  get diagnostics v_atual = row_count;

  -- unidades do contrato: cadastro (itens ativos/suspensos) e vínculos da unidade
  with u as (
    select i.contrato, i.cod_empresa, i.cod_unidade, max(i.unidade) as unidade from public.fat_itens i
     where i.status in ('ATIVO', 'SUSPENSO') and i.cod_unidade is not null and not i.kit_contrato and i.contrato is not null group by i.contrato, i.cod_empresa, i.cod_unidade
    union
    select l.contrato, l.cod_empresa, l.cod_unidade, max(s.unidade) from public.fat_unidade_contrato l
      left join public.fat_uso s on s.cod_empresa = l.cod_empresa and s.cod_unidade = l.cod_unidade group by l.contrato, l.cod_empresa, l.cod_unidade),
  ins as (
    insert into public.anuais_unidades (contrato, cod_empresa, cod_unidade, unidade)
    select u.contrato, u.cod_empresa, u.cod_unidade, u.unidade from u where exists (select 1 from public.anuais_contratos a where a.contrato = u.contrato) and u.cod_unidade is not null
    on conflict (contrato, cod_unidade) do nothing
    returning 1)
  select count(*) into v_unid from ins;

  -- franquia e valor da placa adicional a partir do serviço de faixa do contrato (só quando o contrato ainda não tem nenhuma condição)
  with ref as (
    select distinct on (a.contrato) a.contrato, i.fx1_qtd, i.fx2_valor, coalesce(date_trunc('month', k.vigencia_inicial)::date, date_trunc('month', public.hoje())::date) as vig
      from public.anuais_contratos a
      join public.contratos k on k.numero = a.contrato
      join public.fat_itens i on i.contrato = a.contrato and i.modo = 'PLACA-FAIXA' and i.status in ('ATIVO', 'SUSPENSO') and not i.kit_contrato and i.fx1_qtd is not null and i.fx2_valor is not null
     where not exists (select 1 from public.anuais_condicoes c where c.contrato = a.contrato)
     order by a.contrato, i.id),
  ins as (
    insert into public.anuais_condicoes (contrato, vigencia_inicio, franquia_placas, valor_placa_adicional, regra_adicional, origem)
    select r.contrato, r.vig, r.fx1_qtd::int, r.fx2_valor, 'Deduzida do serviço de faixa do contrato (1ª faixa = franquia; 2ª faixa = placa adicional)', 'deduzida' from ref r
    on conflict (contrato, vigencia_inicio) do nothing
    returning 1)
  select count(*) into v_cond from ins;

  return jsonb_build_object('contratos_novos', v_novos, 'contratos_atualizados', v_atual, 'unidades', v_unid, 'condicoes', v_cond);
end $$;

grant execute on function public.anuais_remover_contrato(text, text) to authenticated;
grant execute on function public.anuais_restaurar_contrato(text) to authenticated;

notify pgrst, 'reload schema';
select public.registrar_versao(125, 'contrato_deixa_de_ser_anual');

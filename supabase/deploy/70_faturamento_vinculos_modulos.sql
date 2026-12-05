-- ProFin — atualização 0070 (faturamento: vínculos do cálculo com Faturamento do mês, Contratos anuais, Renovações e Descontos/isenções; painel único do ciclo). Para bancos que JÁ rodaram 0069. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0070 — Faturamento: vínculos do Cálculo com Faturamento do mês, Contratos anuais, Renovação de contratos e Descontos e isenções; painel único do ciclo.
-- A chave comum é o nº do contrato do Omie (contratos.numero = fat_itens.contrato = titulos.numero_contrato = anuais_contratos.contrato = renovacao_ciclos.numero_contrato = concessoes.contrato).
-- fn_fat_vinculos(competência) devolve UMA linha por contrato do cálculo, com:
--   • EMITIDO no Omie: soma dos títulos do contrato emitidos no mês (fora cancelados) × valor calculado  → alertas emitido_diverge, lancado_sem_titulo
--   • ANUAL: anuidade + adicional de fn_anuais_mes × valor calculado no mês em que o anual fatura       → anual_diverge, anual_nao_faturado
--   • RENOVAÇÃO: ciclo mais recente (status, índice, valor antigo → novo)                               → renovacao_pendente (ciclo do mês não concluído), renovacao_valor_diferente (renovado, contrato fixo, valor diferente)
--   • CONCESSÃO (descontos e isenções aprovadas/finalizadas e vigentes no mês) × desconto aplicado nos itens → concessao_nao_aplicada, desconto_sem_concessao
-- fat_aplicar_concessao(concessão, contrato) aplica o desconto/isenção da concessão (percentual e vigência) em todos os itens ativos/suspensos do contrato.
-- fn_fat_painel(competência) junta, em UMA chamada leve, o progresso da conferência, os contadores dos vínculos e os do passo a passo (em vez de a tela baixar milhares de linhas só para contar).
-- Pode ser rodado de novo sem erro.

drop function if exists public.fn_fat_vinculos(date);
create or replace function public.fn_fat_vinculos(p_competencia date) returns table (
  contrato text,
  emitido numeric, qtd_titulos int, notas text,
  anual_total numeric, anual_faturado boolean, anual_valor_faturado numeric, anual_alerta text,
  ren_competencia date, ren_status text, ren_valor_antigo numeric, ren_valor_novo numeric, ren_indice text, ren_taxa numeric, ren_isento boolean, ren_nova_vigencia date,
  conc_id bigint, conc_tipo text, conc_pct numeric, conc_inicio date, conc_fim date, conc_situacao text, conc_qtd int, desconto_itens_pct numeric,
  alertas text[])
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  v as (select x.* from public.vw_fat_contratos x where x.competencia = (select comp from c)),
  em as (
    select t.numero_contrato as contrato, round(sum(t.valor_conta), 2) as emitido, count(*)::int as qtd, string_agg(distinct nullif(t.nota_fiscal, ''), ', ') as notas
      from public.titulos t
     where t.numero_contrato is not null and t.emissao >= (select comp from c) and t.emissao < ((select comp from c) + interval '1 month')::date and t.situacao not ilike 'cancel%'
     group by t.numero_contrato),
  an as (select a.contrato, a.total_calculado, a.faturado, a.valor_faturado, a.alerta from public.fn_anuais_mes(p_competencia) a),
  ren as (
    select distinct on (r.numero_contrato) r.numero_contrato as contrato, r.competencia, r.status, r.valor_antigo, r.valor_novo, r.indice, r.taxa, r.isento_reajuste, r.nova_vigencia
      from public.vw_renovacao_pipeline r
     where r.competencia <= (select comp from c) and r.competencia >= ((select comp from c) - interval '12 months')::date
     order by r.numero_contrato, r.competencia desc),
  cnpjs as (select k.numero as contrato, k.cnpj from public.contratos k join v on v.contrato = k.numero),
  conc as (
    select distinct on (z.contrato) z.contrato, z.id, z.tipo, z.pct, z.mes_inicio, z.mes_fim, z.situacao
      from (select cn.contrato, x.id, x.tipo, x.pct, x.mes_inicio, x.mes_fim, x.situacao
              from cnpjs cn
              join public.vw_concessoes x on (x.contrato = cn.contrato or (x.contrato is null and x.cnpj = cn.cnpj and (select count(*) from cnpjs c2 where c2.cnpj = cn.cnpj) = 1))
             where x.situacao in ('aprovada', 'finalizada') and x.mes_inicio <= (select comp from c) and x.mes_fim >= (select comp from c)) z
     order by z.contrato, z.pct desc, z.id desc),
  conc_n as (select z.contrato, count(*)::int as n from (
    select cn.contrato from cnpjs cn join public.vw_concessoes x on (x.contrato = cn.contrato or (x.contrato is null and x.cnpj = cn.cnpj and (select count(*) from cnpjs c2 where c2.cnpj = cn.cnpj) = 1))
     where x.situacao in ('aprovada', 'finalizada') and x.mes_inicio <= (select comp from c) and x.mes_fim >= (select comp from c)) z group by z.contrato),
  di as (
    select i.contrato, max(i.desconto_pct) as pct from public.fat_itens i, c
     where i.status in ('ATIVO', 'SUSPENSO') and i.contrato is not null and i.desconto_pct is not null
       and c.comp >= coalesce(date_trunc('month', i.desconto_inicio)::date, c.comp) and (i.desconto_fim is null or c.comp <= i.desconto_fim)
     group by i.contrato)
  select v.contrato,
         em.emitido, em.qtd, em.notas,
         an.total_calculado, an.faturado, an.valor_faturado, an.alerta,
         ren.competencia, ren.status, ren.valor_antigo, ren.valor_novo, ren.indice, ren.taxa, ren.isento_reajuste, ren.nova_vigencia,
         conc.id, conc.tipo, conc.pct, conc.mes_inicio, conc.mes_fim, conc.situacao, coalesce(conc_n.n, 0), di.pct,
         array_remove(array[
           case when em.emitido is not null and (not v.anual or v.anual_fatura_no_mes) and abs(em.emitido - v.valor_novo) > 1 then 'emitido_diverge' end,
           case when v.faturado and em.emitido is null then 'lancado_sem_titulo' end,
           case when v.anual_fatura_no_mes and an.contrato is not null and abs(v.valor_novo - an.total_calculado) > 1 then 'anual_diverge' end,
           case when v.anual_fatura_no_mes and not coalesce(an.faturado, false) then 'anual_nao_faturado' end,
           case when ren.competencia = (select comp from c) and ren.status <> 'renovado' then 'renovacao_pendente' end,
           case when ren.status = 'renovado' and ren.competencia >= ((select comp from c) - interval '2 months')::date and v.etapa in ('Constantes', 'Pré-notas') and abs(v.valor_novo - ren.valor_novo) > 1 then 'renovacao_valor_diferente' end,
           case when conc.id is not null and (di.pct is null or di.pct < conc.pct - 0.0005) then 'concessao_nao_aplicada' end,
           case when di.pct is not null and conc.id is null then 'desconto_sem_concessao' end
         ], null)
    from v
    left join em on em.contrato = v.contrato
    left join an on an.contrato = v.contrato
    left join ren on ren.contrato = v.contrato
    left join conc on conc.contrato = v.contrato
    left join conc_n on conc_n.contrato = v.contrato
    left join di on di.contrato = v.contrato
   order by v.contrato
$$;

-- Aplica a concessão (percentual e vigência) em todos os itens ativos/suspensos do contrato.
create or replace function public.fat_aplicar_concessao(p_concessao_id bigint, p_contrato text) returns int
language plpgsql security definer set search_path = public as $$
declare x record; r record; v_n int := 0;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para corrigir o cadastro do faturamento.' using errcode = '42501'; end if;
  select c.id, c.pct, c.mes_inicio, c.mes_fim, c.situacao into x from public.vw_concessoes c where c.id = p_concessao_id;
  if not found then raise exception 'Concessão % não encontrada.', p_concessao_id; end if;
  if x.situacao not in ('aprovada', 'finalizada') then raise exception 'Só concessão aprovada ou finalizada pode ser aplicada ao faturamento (situação: %).', x.situacao; end if;
  if not exists (select 1 from public.fat_itens i where i.contrato = p_contrato and i.status in ('ATIVO', 'SUSPENSO')) then raise exception 'O contrato % não tem itens ativos ou suspensos.', p_contrato; end if;
  for r in select i.id from public.fat_itens i where i.contrato = p_contrato and i.status in ('ATIVO', 'SUSPENSO') order by i.id loop
    perform public.fat_atualizar_item(r.id, jsonb_build_object('desconto_pct', least(x.pct, 1), 'desconto_inicio', x.mes_inicio, 'desconto_fim', x.mes_fim));
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- Painel do ciclo: progresso da conferência + contadores dos vínculos e do passo a passo, numa chamada só.
create or replace function public.fn_fat_painel(p_competencia date) returns jsonb
language sql stable as $$
  with ex as (select e.tipo, e.revisada, e.severidade from public.fat_excecoes(p_competencia) e where e.tipo in ('unidade_nova', 'ativo_fora_operacao', 'uso_sem_cobranca', 'ativo_sem_uso')),
  vi as (select unnest(x.alertas) as a from public.fn_fat_vinculos(p_competencia) x),
  vc as (select jsonb_object_agg(a, n) as j from (select a, count(*) as n from vi group by a) t),
  pe as (
    select jsonb_object_agg(k.etapa, k.n) as j from (
      select v.etapa, count(*) as n from public.vw_fat_contratos v
       where v.competencia = date_trunc('month', p_competencia)::date and not (v.anual and not v.anual_fatura_no_mes)
         and (v.qtd_alteradas > 0 or abs(v.diferenca_referencia) > 0.5 or v.pendentes_manuais > 0)
       group by v.etapa) k)
  select jsonb_build_object(
    'progresso', public.fn_fat_conferencia_progresso(p_competencia),
    'vinculos', coalesce((select j from vc), '{}'::jsonb),
    'por_etapa', coalesce((select j from pe), '{}'::jsonb),
    'unidades_novas', (select count(*) from ex where tipo = 'unidade_nova' and not revisada and severidade = 'alerta'),
    'situacao_alertas', (select count(*) from ex where tipo in ('ativo_fora_operacao', 'uso_sem_cobranca', 'ativo_sem_uso') and not revisada and severidade = 'alerta'),
    'unidades_sem_contrato', (select count(*) from public.fn_fat_unidades_contrato(p_competencia) u where u.situacao in ('sem_contrato', 'inexistente') and (not u.nova or (u.usada_para = 'OPERACIONAL' and u.placas > 0))),
    'consultas_implantacao', (select count(*) from public.fn_fat_contratos_nunca_faturaram(p_competencia) n where n.implantacao is null))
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

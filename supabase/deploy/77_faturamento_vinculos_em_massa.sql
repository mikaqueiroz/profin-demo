-- ProFin — atualização 0077 (faturamento: justificar/ignorar os alertas de vínculo em massa; “lançado sem título” e “crítica na análise” só depois que o faturamento do mês começa). Para bancos que JÁ rodaram 0076. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0077 — Faturamento: justificar, ignorar ou reabrir os alertas de vínculo EM MASSA.
-- fat_vinculo_revisar_massa(competência, contratos, alertas, status, nota): para cada contrato da lista, aplica o status (justificado ou ignorado) em todos os alertas
-- que ele tem hoje, ou só nos tipos pedidos (alertas nulo = todos os pendentes). Status nulo reabre (apaga a revisão) dos tipos pedidos. Devolve quantos contratos e alertas.
-- Também: “lançado sem título” e “crítica na análise” só valem depois que o faturamento do mês começou (há título emitido no mês); o faturamento roda no dia 1 e a análise vem depois.
-- Pode ser rodado de novo sem erro.

create or replace function public.fn_fat_vinculos(p_competencia date) returns table (
  contrato text,
  emitido numeric, qtd_titulos int, notas text,
  anual_total numeric, anual_faturado boolean, anual_valor_faturado numeric, anual_alerta text,
  ren_competencia date, ren_status text, ren_valor_antigo numeric, ren_valor_novo numeric, ren_indice text, ren_taxa numeric, ren_isento boolean, ren_nova_vigencia date,
  ren_reajuste_pct numeric, ren_reajuste_aplicado boolean, ren_reajuste_aplicado_em timestamptz,
  conc_id bigint, conc_tipo text, conc_pct numeric, conc_inicio date, conc_fim date, conc_situacao text, conc_qtd int, desconto_itens_pct numeric,
  analise_critica text, analise_variacao numeric, analise_conferido boolean, analise_motivo text,
  lancado_sugerido boolean,
  alertas text[], revisados jsonb)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  -- o faturamento do mês só roda no dia 1: antes de haver título emitido no mês, “lançado sem título” e “crítica na análise” não fazem sentido
  fatu as (select exists (select 1 from public.titulos t where t.numero_contrato is not null and t.emissao >= (select comp from c) and t.emissao < ((select comp from c) + interval '1 month')::date and t.situacao not ilike 'cancel%') as iniciado),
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
  rj as (select r.contrato, r.ciclo_competencia, r.aplicado_em from public.fat_reajustes_aplicados r),
  cnpjs as (select k.numero as contrato, k.cnpj from public.contratos k join v on v.contrato = k.numero),
  anf as (select a.cnpj, a.critica, a.variacao, a.conferido, a.motivo from public.fn_analise_faturamento(p_competencia) a),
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
     group by i.contrato),
  rv as (select r.contrato, r.alerta, r.status, r.nota, r.por_nome, r.em from public.fat_vinculo_revisoes r where r.competencia = (select comp from c)),
  x as (
    select v.contrato as contrato, v.faturado as lancado_flag, v.anual, v.anual_fatura_no_mes, v.valor_novo,
           em.emitido, em.qtd, em.notas,
           an.contrato as an_contrato, an.total_calculado, an.faturado as an_faturado, an.valor_faturado, an.alerta as an_alerta,
           ren.competencia as ren_comp, ren.status as ren_status, ren.valor_antigo, ren.valor_novo as ren_valor_novo, ren.indice, ren.taxa, ren.isento_reajuste, ren.nova_vigencia,
           rj.aplicado_em as rj_em, (rj.contrato is not null) as rj_aplicado,
           conc.id as conc_id, conc.tipo, conc.pct, conc.mes_inicio, conc.mes_fim, conc.situacao as conc_situacao, coalesce(conc_n.n, 0) as conc_qtd, di.pct as di_pct,
           anf.critica, anf.variacao, anf.conferido as anf_conferido, anf.motivo as anf_motivo,
           (not v.faturado and em.emitido is not null and v.valor_novo > 0 and abs(em.emitido - v.valor_novo) <= 1 and (not v.anual or v.anual_fatura_no_mes)) as sugerido,
           array_remove(array[
             case when em.emitido is not null and (not v.anual or v.anual_fatura_no_mes) and abs(em.emitido - v.valor_novo) > 1 then 'emitido_diverge' end,
             case when v.faturado and em.emitido is null and (select iniciado from fatu) then 'lancado_sem_titulo' end,
             case when v.anual_fatura_no_mes and an.contrato is not null and abs(v.valor_novo - an.total_calculado) > 1 then 'anual_diverge' end,
             case when v.anual_fatura_no_mes and not coalesce(an.faturado, false) then 'anual_nao_faturado' end,
             case when ren.competencia = (select comp from c) and ren.status <> 'renovado' then 'renovacao_pendente' end,
             case when ren.status = 'renovado' and ren.competencia >= ((select comp from c) - interval '2 months')::date and v.etapa in ('Constantes', 'Pré-notas') and abs(v.valor_novo - ren.valor_novo) > 1 then 'renovacao_valor_diferente' end,
             case when ren.status = 'renovado' and ren.competencia >= ((select comp from c) - interval '1 month')::date and abs(coalesce(ren.valor_novo, ren.valor_antigo) - ren.valor_antigo) > 0.01 and rj.contrato is null then 'reajuste_nao_aplicado' end,
             case when conc.id is not null and (di.pct is null or di.pct < conc.pct - 0.0005) then 'concessao_nao_aplicada' end,
             case when di.pct is not null and conc.id is null then 'desconto_sem_concessao' end,
             case when anf.critica is not null and not anf.conferido and (select iniciado from fatu) then 'analise_critica' end
           ], null) as brutos
      from v
      left join em on em.contrato = v.contrato
      left join an on an.contrato = v.contrato
      left join ren on ren.contrato = v.contrato
      left join rj on rj.contrato = ren.contrato and rj.ciclo_competencia = ren.competencia
      left join conc on conc.contrato = v.contrato
      left join conc_n on conc_n.contrato = v.contrato
      left join di on di.contrato = v.contrato
      left join cnpjs on cnpjs.contrato = v.contrato
      left join anf on anf.cnpj = cnpjs.cnpj)
  select x.contrato,
         x.emitido, x.qtd, x.notas,
         x.total_calculado, x.an_faturado, x.valor_faturado, x.an_alerta,
         x.ren_comp, x.ren_status, x.valor_antigo, x.ren_valor_novo, x.indice, x.taxa, x.isento_reajuste, x.nova_vigencia,
         case when x.valor_antigo > 0 and x.ren_valor_novo is not null then round(x.ren_valor_novo / x.valor_antigo - 1, 6) end, x.rj_aplicado, x.rj_em,
         x.conc_id, x.tipo, x.pct, x.mes_inicio, x.mes_fim, x.conc_situacao, x.conc_qtd, x.di_pct,
         x.critica, x.variacao, x.anf_conferido, x.anf_motivo,
         x.sugerido,
         coalesce((select array_agg(a) from unnest(x.brutos) a where not exists (select 1 from rv where rv.contrato = x.contrato and rv.alerta = a)), '{}'::text[]),
         coalesce((select jsonb_agg(jsonb_build_object('alerta', rv.alerta, 'status', rv.status, 'nota', rv.nota, 'por', rv.por_nome, 'em', rv.em) order by rv.alerta)
                     from rv where rv.contrato = x.contrato and rv.alerta = any (x.brutos)), '[]'::jsonb)
    from x
   order by x.contrato
$$;

create or replace function public.fat_vinculo_revisar_massa(p_competencia date, p_contratos text[], p_alertas text[], p_status text, p_nota text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_comp date := date_trunc('month', p_competencia)::date; v_nome text; v_n int; v_c int;
  v_validos text[] := array['emitido_diverge', 'lancado_sem_titulo', 'anual_diverge', 'anual_nao_faturado', 'renovacao_pendente', 'renovacao_valor_diferente', 'reajuste_nao_aplicado', 'concessao_nao_aplicada', 'desconto_sem_concessao', 'analise_critica'];
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para revisar os vínculos do faturamento.' using errcode = '42501'; end if;
  if p_contratos is null or cardinality(p_contratos) = 0 then raise exception 'Escolha ao menos um contrato.'; end if;
  if p_alertas is not null and exists (select 1 from unnest(p_alertas) a where a <> all (v_validos)) then raise exception 'Alerta inválido na lista.'; end if;
  if p_status is null then   -- reabrir
    with d as (delete from public.fat_vinculo_revisoes where competencia = v_comp and contrato = any (p_contratos) and (p_alertas is null or alerta = any (p_alertas)) returning contrato)
    select count(*), count(distinct contrato) into v_n, v_c from d;
    return jsonb_build_object('alertas', v_n, 'contratos', v_c);
  end if;
  if p_status not in ('justificado', 'ignorado') then raise exception 'Use justificado ou ignorado.'; end if;
  if p_status = 'justificado' and nullif(trim(coalesce(p_nota, '')), '') is null then raise exception 'Informe a justificativa.'; end if;
  select coalesce(nome, email) into v_nome from public.profiles where id = auth.uid();
  with v as (select x.contrato, a as alerta from public.fn_fat_vinculos(v_comp) x, unnest(x.alertas) a where x.contrato = any (p_contratos) and (p_alertas is null or a = any (p_alertas))),
  i as (
    insert into public.fat_vinculo_revisoes (competencia, contrato, alerta, status, nota, por, por_nome)
    select v_comp, v.contrato, v.alerta, p_status, nullif(trim(coalesce(p_nota, '')), ''), auth.uid(), v_nome from v
    on conflict (competencia, contrato, alerta) do update set status = excluded.status, nota = excluded.nota, por = excluded.por, por_nome = excluded.por_nome, em = now()
    returning contrato)
  select count(*), count(distinct contrato) into v_n, v_c from i;
  return jsonb_build_object('alertas', v_n, 'contratos', v_c);
end $$;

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

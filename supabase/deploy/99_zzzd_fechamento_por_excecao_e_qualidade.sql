-- ProFin — atualização 0182 (fechamento por exceção: fila por impacto em R$, resolver os sem pendência de uma vez e métricas de qualidade do fechamento). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0182 — Fechamento por exceção e métricas de qualidade do fechamento.
--   • fn_fat_resolver_fila: a fila do “Resolver o mês” passa a vir ordenada pelo IMPACTO em R$ (diferença entre o valor calculado e o do mês anterior; maiores primeiro) e traz a coluna impacto.
--   • fat_resolver_sem_pendencia(competência, simular): marca como conferido, de uma vez, os contratos que NÃO mudaram em relação ao mês anterior (mesmo valor), sem pendência, sem desconto em vigor e ainda não
--     conferidos. Com simular = true só diz quantos e quanto (nada é gravado). Fica registrado “Resolvido automaticamente” na nota do contrato; dá para destravar um a um como qualquer contrato resolvido.
--   • fn_fat_qualidade(meses): por competência — contratos, conferidos, lançados, resolvidos automaticamente, taxa de acerto do cálculo (contratos cujo calculado bate com o que foi faturado, tolerância de
--     R$ 1,00), diferença total calculado × faturado, dias entre o primeiro cálculo e a última conferência e correções feitas no cadastro nesse período (histórico dos itens).
-- Só mudam a fila (nova coluna e ordem) e funções novas. Pode ser rodado de novo sem erro.

drop function if exists public.fn_fat_resolver_fila(date);
create or replace function public.fn_fat_resolver_fila(p_competencia date)
returns table (contrato text, cliente text, etapa text, valor_novo numeric, valor_anterior numeric, valor_omie numeric, motivos text[], desconto boolean, desconto_revisado boolean, conferido boolean, resolvido boolean, impacto numeric)
language sql stable as $$
  with comp as (select date_trunc('month', p_competencia)::date as c),
  v as (select x.* from public.vw_fat_contratos x, comp where x.competencia = comp.c),
  vin as (select y.* from public.fn_fat_vinculos(p_competencia) y),
  susp as (select s.contrato from public.fn_fat_suspensos(p_competencia) s where not s.validado),
  nun as (select n.contrato from public.fn_fat_contratos_nunca_faturaram(p_competencia) n where n.respondido_em is null),
  b as (
    select v.contrato, v.cliente, v.etapa, v.valor_novo, v.valor_anterior, v.valor_omie, v.conferido,
           (public.fat_concessao_em_vigor(p_competencia, v.contrato) or coalesce(vin.desconto_itens_pct, 0) > 0) as desconto,
           exists (select 1 from public.fat_desconto_revisao r, comp where r.competencia = comp.c and r.contrato = v.contrato) as desc_rev,
           array_remove(array[
             case when v.qtd_valor > 0 then 'Valor mudou em relação ao mês anterior' end,
             case when v.qtd_faixa > 0 then 'Faixa ou placas mudaram' end,
             case when v.qtd_novos > 0 or v.qtd_removidos > 0 then 'Serviço novo ou removido' end,
             case when v.pendentes_manuais > 0 then 'Valor manual pendente' end,
             case when exists (select 1 from susp where susp.contrato = v.contrato) then 'Suspenso sem validação' end,
             case when exists (select 1 from nun where nun.contrato = v.contrato) then 'Nunca faturou: confirmar' end,
             case when cardinality(coalesce((select array_agg(a) from unnest(vin.alertas) a where not coalesce(vin.revisados ? a, false)), '{}'::text[])) > 0 then 'Alerta de vínculo com outro módulo' end,
             case when exists (select 1 from public.contrato_implantacoes im, comp where im.contrato = v.contrato and im.situacao = 'a_faturar' and im.faturar_em <= comp.c) then 'Implantação a faturar por OS' end
           ], null) as mot
      from v left join vin on vin.contrato = v.contrato)
  select b.contrato, b.cliente, b.etapa, b.valor_novo, b.valor_anterior, b.valor_omie,
         case when b.desconto then array_append(b.mot, 'Desconto em vigor: revisar') else b.mot end,
         b.desconto, b.desc_rev, b.conferido, (b.conferido and (not b.desconto or b.desc_rev)),
         round(abs(coalesce(b.valor_novo, 0) - coalesce(b.valor_anterior, 0)), 2)
    from b
   where public.param('fat_resolver_todos') = 1 or cardinality(b.mot) > 0 or b.desconto
   order by abs(coalesce(b.valor_novo, 0) - coalesce(b.valor_anterior, 0)) desc, coalesce(b.valor_novo, 0) desc, b.contrato
$$;

create or replace function public.fat_resolver_sem_pendencia(p_competencia date, p_simular boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_comp date := date_trunc('month', p_competencia)::date; r record; v_n int := 0; v_valor numeric := 0; v_amostra text[] := '{}';
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para resolver contratos do faturamento.' using errcode = '42501'; end if;
  for r in
    select v.contrato, v.valor_novo
      from public.vw_fat_contratos v
     where v.competencia = v_comp and not v.conferido and not v.faturado
       and v.valor_novo is not null and v.valor_novo > 0 and v.valor_anterior is not null and abs(v.valor_novo - v.valor_anterior) < 0.01
       and v.pendentes_manuais = 0 and v.qtd_alteradas = 0
       and not exists (select 1 from public.fn_fat_resolver_fila(v_comp) f where f.contrato = v.contrato and (cardinality(f.motivos) > 0 or f.desconto))
     order by v.contrato
  loop
    v_n := v_n + 1; v_valor := v_valor + r.valor_novo;
    if cardinality(v_amostra) < 10 then v_amostra := v_amostra || r.contrato; end if;
    if not p_simular then perform public.fat_andamento_definir(v_comp, r.contrato, 'conferido', true, 'Resolvido automaticamente: mesmo valor do mês anterior, sem pendência e sem desconto'); end if;
  end loop;
  return jsonb_build_object('contratos', v_n, 'valor', round(v_valor, 2), 'simulado', p_simular, 'amostra', to_jsonb(v_amostra));
end $$;

create or replace function public.fn_fat_qualidade(p_meses int default 6) returns table (
  competencia date, contratos int, conferidos int, lancados int, automaticos int, comparaveis int, acertos int, taxa_acerto numeric, diferenca_total numeric,
  primeiro_calculo timestamptz, ultima_conferencia timestamptz, dias_fechamento numeric, correcoes_cadastro int)
language sql stable as $$
  with comps as (select distinct c.competencia from public.fat_linhas c order by 1 desc limit greatest(1, least(coalesce(p_meses, 6), 24))),
  base as (
    select v.competencia, v.contrato, v.valor_novo, fa.faturado, a.conferido, a.faturado as lancado, (a.nota like 'Resolvido automaticamente%') as auto, a.conferido_em
      from public.vw_fat_contratos v
      join comps on comps.competencia = v.competencia
      left join public.fat_andamento a on a.competencia = v.competencia and a.contrato = v.contrato
      left join lateral (
        select round(sum(t.valor_conta), 2) as faturado
          from public.titulos t
         where t.numero_contrato = v.contrato and t.emissao >= (v.competencia - interval '1 month')::date and t.emissao < v.competencia
           and lower(t.situacao) not like '%cancelad%' and public.fn_categoria_operacional(t.categoria)
        having sum(t.valor_conta) is not null and sum(t.valor_conta) <> 0
      ) fa on true
     where coalesce(v.valor_novo, 0) > 0),
  agg as (
    select b.competencia, count(*)::int as contratos, count(*) filter (where b.conferido)::int as conferidos, count(*) filter (where b.lancado)::int as lancados,
           count(*) filter (where b.auto)::int as automaticos, count(*) filter (where b.faturado is not null)::int as comparaveis,
           count(*) filter (where b.faturado is not null and abs(b.valor_novo - b.faturado) <= 1)::int as acertos,
           round(coalesce(sum(abs(b.valor_novo - b.faturado)) filter (where b.faturado is not null), 0), 2) as diferenca_total,
           max(b.conferido_em) as ultima_conferencia
      from base b group by b.competencia),
  calc as (select l.competencia, min(l.em) as primeiro from public.fat_calculo_log l group by l.competencia)
  select a.competencia, a.contratos, a.conferidos, a.lancados, a.automaticos, a.comparaveis, a.acertos,
         case when a.comparaveis > 0 then round(a.acertos::numeric / a.comparaveis * 100, 1) end,
         a.diferenca_total, c.primeiro, a.ultima_conferencia,
         case when c.primeiro is not null and a.ultima_conferencia is not null then round(extract(epoch from (a.ultima_conferencia - c.primeiro)) / 86400, 1) end,
         (select count(*)::int from public.fat_itens_historico h where c.primeiro is not null and h.em >= c.primeiro and h.em <= coalesce(a.ultima_conferencia, now()))
    from agg a left join calc c on c.competencia = a.competencia
   order by a.competencia desc
$$;

grant execute on function public.fn_fat_resolver_fila(date) to authenticated;
grant execute on function public.fat_resolver_sem_pendencia(date, boolean) to authenticated;
grant execute on function public.fn_fat_qualidade(int) to authenticated;
notify pgrst, 'reload schema';
select public.registrar_versao(182, 'fechamento_por_excecao_e_qualidade');

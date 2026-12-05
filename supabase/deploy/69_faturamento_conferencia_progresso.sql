-- ProFin — atualização 0069 (faturamento: indicador de quanto da conferência do mês foi feito e quanto falta). Para bancos que JÁ rodaram 0068. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0069 — Faturamento: indicador de quanto da conferência do mês foi feito e quanto falta (dashboard e Cálculo do faturamento).
-- fn_fat_conferencia_progresso(competência) devolve UMA linha (jsonb) com o andamento da conferência. Sem competência, usa a conferência em andamento (iniciada e não concluída)
-- mais recente; se não houver, o último mês calculado. Conta os contratos que cobram no mês (fora os anuais que não faturam no mês), na mesma regra do passo a passo:
--   conferidos (1 · Conferido), lançados (2 · Lançado), completos (os dois) e o valor calculado de cada grupo, mais o que ainda falta.
-- Pode ser rodado de novo sem erro.

create or replace function public.fn_fat_conferencia_progresso(p_competencia date default null) returns jsonb
language sql stable as $$
  with c as (
    select coalesce(date_trunc('month', p_competencia)::date,
                    (select f.competencia from public.fat_conferencia f where f.iniciada_em is not null and f.concluida_em is null order by f.competencia desc limit 1),
                    (select max(l.competencia) from public.fat_linhas l)) as comp),
  b as (
    select v.contrato, v.valor_novo, v.pendentes_manuais, coalesce(v.conferido, false) as conferido, coalesce(v.faturado, false) as lancado
      from public.vw_fat_contratos v
     where v.competencia = (select comp from c) and v.linhas_cobrando > 0 and not (v.anual and not v.anual_fatura_no_mes)),
  s as (
    select count(*)::int as total,
           count(*) filter (where conferido)::int as conferidos,
           count(*) filter (where lancado)::int as lancados,
           count(*) filter (where conferido and lancado)::int as completos,
           count(*) filter (where pendentes_manuais > 0)::int as com_manual_pendente,
           round(coalesce(sum(valor_novo), 0), 2) as valor_total,
           round(coalesce(sum(valor_novo) filter (where conferido), 0), 2) as valor_conferido,
           round(coalesce(sum(valor_novo) filter (where lancado), 0), 2) as valor_lancado,
           round(coalesce(sum(valor_novo) filter (where conferido and lancado), 0), 2) as valor_completo
      from b)
  select jsonb_build_object(
    'competencia', (select comp from c),
    'sem_calculo', (s.total = 0),
    'iniciada_em', f.iniciada_em, 'iniciada_por', f.iniciada_por_nome, 'concluida_em', f.concluida_em, 'concluida_por', f.concluida_por_nome,
    'total', s.total, 'conferidos', s.conferidos, 'lancados', s.lancados, 'completos', s.completos, 'com_manual_pendente', s.com_manual_pendente,
    'faltam_conferir', s.total - s.conferidos, 'faltam_lancar', s.total - s.lancados, 'faltam_completar', s.total - s.completos,
    'valor_total', s.valor_total, 'valor_conferido', s.valor_conferido, 'valor_lancado', s.valor_lancado, 'valor_completo', s.valor_completo,
    'valor_falta_conferir', s.valor_total - s.valor_conferido, 'valor_falta_lancar', s.valor_total - s.valor_lancado, 'valor_falta_completar', s.valor_total - s.valor_completo)
    from s left join public.fat_conferencia f on f.competencia = (select comp from c)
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

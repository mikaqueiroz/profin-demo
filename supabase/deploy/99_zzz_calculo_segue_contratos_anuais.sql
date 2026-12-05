-- ProFin — atualização 0178 (o cálculo do faturamento segue o que está na aba Contratos anuais: valor do mês, meses e situação). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0178 — Contrato anual no cálculo do faturamento segue o que está na aba Contratos anuais.
-- Até aqui o cálculo só zerava o contrato anual fora dos meses de faturamento; no mês de faturamento somava os serviços do cadastro (sem olhar o valor da aba) e ignorava a situação da aba.
-- Agora, depois do cálculo mensal (e só nos contratos que não estão com o checklist Conferido/Lançado):
--   • situação Suspenso ou Cancelado na aba: o contrato não fatura (R$ 0,00), em qualquer mês;
--   • mês de faturamento da aba (e contrato Ativo com valor na aba): o valor do contrato é o da aba — anuidade + adicional de placas do período (fn_anuais_mes.total_calculado), ou o valor já
--     lançado como faturado na aba. Esse valor fica no serviço de maior valor do contrato; os demais serviços ficam em R$ 0,00 (“incluído na anuidade”);
--   • fora dos meses de faturamento da aba: continua sem cobrar (como antes, 0094).
-- Contrato anual sem valor na aba mantém o cálculo pelos serviços. Pode ser rodado de novo sem erro.

create or replace function public._fat_anuais_aplicar(p_competencia date) returns int
language plpgsql security definer set search_path = public as $$
declare
  v_comp date := date_trunc('month', p_competencia)::date; r record; v_hold bigint; v_n int := 0; v_tot numeric; v_mem text;
begin
  for r in
    select a.contrato, a.situacao, a.meses_faturamento, a.valor_total, m.total_calculado, m.faturado, m.valor_faturado, m.valor_anuidade, m.adicional_periodo
      from public.anuais_contratos a
      left join public.fn_anuais_mes(v_comp) m on m.contrato = a.contrato
     where exists (select 1 from public.fat_linhas l where l.competencia = v_comp and l.contrato = a.contrato)
       and not exists (select 1 from public.fat_andamento d where d.competencia = v_comp and d.contrato = a.contrato and (d.conferido or d.faturado))
  loop
    if r.situacao <> 'Ativo' then
      update public.fat_linhas l set cobra = false, tipo_valor = 'sem_cobranca', valor_calc = 0,
             memoria = 'Contrato anual ' || lower(r.situacao) || ' em Contratos anuais: não fatura'
       where l.competencia = v_comp and l.contrato = r.contrato and (l.cobra or l.valor_calc <> 0);
      if found then v_n := v_n + 1; end if;
    elsif r.meses_faturamento is not null and extract(month from v_comp)::int = any (r.meses_faturamento) and r.valor_total is not null and r.total_calculado is not null then
      select l.item_id into v_hold from public.fat_linhas l where l.competencia = v_comp and l.contrato = r.contrato and l.cobra order by l.valor_calc desc, l.item_id limit 1;
      if v_hold is null then continue; end if;
      v_tot := case when r.faturado then coalesce(r.valor_faturado, r.total_calculado) else r.total_calculado end;
      v_mem := 'Contrato anual (Contratos anuais): ' ||
               case when r.faturado then 'valor já faturado R$ ' || public.fat_brl(v_tot)
                    else 'anuidade R$ ' || public.fat_brl(coalesce(r.valor_total, 0)) || case when coalesce(r.adicional_periodo, 0) <> 0 then ' + adicional de placas R$ ' || public.fat_brl(r.adicional_periodo) else '' end end;
      update public.fat_linhas l set tipo_valor = 'calculado', cobra = true, valor_calc = v_tot, memoria = v_mem where l.competencia = v_comp and l.item_id = v_hold;
      update public.fat_linhas l set cobra = false, tipo_valor = 'sem_cobranca', valor_calc = 0, memoria = 'Incluído na anuidade do contrato (valor em Contratos anuais)'
       where l.competencia = v_comp and l.contrato = r.contrato and l.item_id <> v_hold and (l.cobra or l.valor_calc <> 0);
      v_n := v_n + 1;
    end if;
  end loop;
  return v_n;
end $$;

create or replace function public.fat_calcular(p_competencia date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_n int := 0; v_an int := 0; r jsonb;
begin
  if public.has_role('admin', 'analista') then v_n := public._fat_reajustes_pendentes(p_competencia); end if;
  r := public._fat_calcular_base(p_competencia);
  if jsonb_typeof(r) = 'object' then
    v_an := public._fat_anuais_aplicar(p_competencia);
    if v_n > 0 then r := r || jsonb_build_object('reajustes_aplicados', v_n); end if;
    if v_an > 0 then r := r || jsonb_build_object('anuais_aplicados', v_an); end if;
  end if;
  return r;
end $$;

revoke all on function public._fat_anuais_aplicar(date) from public, anon, authenticated;
grant execute on function public.fat_calcular(date) to authenticated;
notify pgrst, 'reload schema';
select public.registrar_versao(178, 'calculo_segue_contratos_anuais');

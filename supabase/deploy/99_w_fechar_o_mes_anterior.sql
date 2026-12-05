-- ProFin — atualização 0121 (fechar o mês anterior depois que o mês virou). Para bancos que JÁ rodaram 0120. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0121 — Fechar o mês anterior depois que o mês virou.
-- Antes só dava para fechar o mês corrente: no dia 1º, o mês que acabou de terminar (ainda sem fechamento) ficava impossível de fechar.
-- Agora fechar_mes aceita também o mês IMEDIATAMENTE anterior, desde que ainda não tenha sido fechado:
--   • os indicadores, a base de inadimplência, a assiduidade e a foto do score são calculados com a data de corte no último dia daquele mês (profin.hoje só dentro da operação);
--   • terminado o fechamento, a data volta a ser a de hoje e o score atual é recalculado;
--   • os números usam a base importada até agora: título pago depois do último dia do mês já aparece como pago.
-- fn_kpis_em(competência) devolve os números da conferência do mês (corrente ou anterior) para a tela de Fechamento mostrar antes de fechar. Pode ser rodado de novo sem erro.

create or replace function public.fechar_mes(p_competencia date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_atual date := date_trunc('month', public.hoje())::date;
  v_comp date := coalesce(date_trunc('month', p_competencia)::date, date_trunc('month', public.hoje())::date);
  v_ind  jsonb;
  v_orig text := coalesce(current_setting('profin.hoje', true), '');
begin
  if auth.uid() is not null and not public.has_role('admin', 'analista') then
    raise exception 'Sem permissão para fechar o mês.' using errcode = '42501';
  end if;
  if v_comp not in (v_atual, (v_atual - interval '1 month')::date) then
    raise exception 'O fechamento só pode ser feito para o mês corrente (%) ou para o mês anterior, se ele ainda não foi fechado (%).', to_char(v_atual, 'MM/YYYY'), to_char((v_atual - interval '1 month')::date, 'MM/YYYY');
  end if;
  if exists (select 1 from public.snapshot_indicadores where competencia = v_comp) then
    raise exception 'A competência % já está fechada.', to_char(v_comp, 'MM/YYYY');
  end if;
  -- mês anterior ainda aberto (o mês virou antes do fechamento): os números são calculados com a data de corte no último dia dele
  if v_comp < v_atual then perform set_config('profin.hoje', ((v_comp + interval '1 month')::date - 1)::text, true); end if;

  perform public.recalcular_score();
  perform public.validar_assiduidade(v_comp);

  select to_jsonb(k) into v_ind from public.vw_kpis_dashboard k;
  v_ind := v_ind || jsonb_build_object('fechamento', public.fn_fechamento_indicadores(v_comp));
  insert into public.snapshot_indicadores (competencia, indicadores, fechado_por)
  values (v_comp, v_ind, auth.uid());

  -- fotos do mês: contratos por situação e a base de inadimplência (com o motivo de cada contrato)
  insert into public.fechamento_contratos (competencia, ativos, suspensos, cancelados)
  select v_comp, count(*) filter (where situacao = 'Ativo'), count(*) filter (where situacao = 'Suspenso'), count(*) filter (where situacao = 'Cancelado')
    from public.contratos
  on conflict (competencia) do nothing;
  insert into public.fechamento_inadimplentes (competencia, numero_contrato, situacao_contrato, cnpj, cliente, data_contrato, quarter, carteira, meses_assinatura,
                                               valor_vencido, qtd_vencidos, qtd_faturado_aberto, qtd_faturado_total, media_atraso_dias, motivo, origem)
  select v_comp, b.numero_contrato, b.situacao_contrato, b.cnpj, b.cliente, b.data_contrato, b.quarter, b.carteira, b.meses_assinatura,
         b.valor_vencido, b.qtd_vencidos, b.qtd_faturado_aberto, b.qtd_faturado_total, b.media_atraso_dias, b.motivo, 'sistema'
    from public.fn_base_inadimplencia_atual() b
  on conflict (competencia, numero_contrato, cliente) do nothing;

  insert into public.snapshot_score (data, cnpj, score, faixa, em_aberto, vencido)
  select public.hoje(), s.cnpj, s.score, s.faixa,
         coalesce(sum(t.valor_a_receber) filter (where t.em_aberto), 0),
         coalesce(sum(t.valor_a_receber) filter (where t.vencido), 0)
    from public.score_atual s
    left join public.vw_titulos t on t.cnpj = s.cnpj
   group by s.cnpj, s.score, s.faixa;

  -- volta para o dia de hoje e recalcula o score atual (o do último dia do mês anterior ficou só na foto do fechamento)
  if v_comp < v_atual then
    perform set_config('profin.hoje', v_orig, true);
    perform public.recalcular_score();
  end if;

  return v_ind;
end $$;

create or replace function public.fn_kpis_em(p_competencia date default null) returns jsonb
language plpgsql set search_path = public as $$
declare
  v_atual date := date_trunc('month', public.hoje())::date;
  v_comp date := coalesce(date_trunc('month', p_competencia)::date, date_trunc('month', public.hoje())::date);
  v_orig text := coalesce(current_setting('profin.hoje', true), '');
  r jsonb;
begin
  if v_comp not in (v_atual, (v_atual - interval '1 month')::date) then raise exception 'Só dá para conferir o mês corrente ou o anterior.'; end if;
  if v_comp < v_atual then perform set_config('profin.hoje', ((v_comp + interval '1 month')::date - 1)::text, true); end if;
  select to_jsonb(k) into r from public.vw_kpis_dashboard k;
  perform set_config('profin.hoje', v_orig, true);
  return r;
end $$;

grant execute on function public.fn_kpis_em(date) to authenticated;
grant execute on function public.fechar_mes(date) to authenticated;

notify pgrst, 'reload schema';
select public.registrar_versao(121, 'fechar_o_mes_anterior');

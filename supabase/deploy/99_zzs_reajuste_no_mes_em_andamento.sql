-- ProFin — atualização 0171 (o reajuste da renovação entra sozinho também no mês que está sendo calculado). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0171 — O reajuste da renovação entra sozinho também no mês que está sendo calculado/conferido (e não só no mês do calendário).
-- O faturamento de um mês é calculado e conferido ANTES de o mês começar (o consolidado do Opslog sai no dia 20; em novembro se trabalha o faturamento de dezembro). A 0167 só aplicava
-- na hora o reajuste de ciclo com competência até o mês do calendário: a renovação de dezembro concluída em novembro ficava sem reajuste (alerta “Reajuste não aplicado” e cálculo no preço antigo)
-- até alguém apertar “Calcular” de novo.
--   • _fat_competencia_em_andamento(): o mês que está sendo trabalhado = o mais novo mês com cálculo (fat_linhas) até 1 mês à frente do calendário; sem cálculo, o mês do calendário.
--   • Ao concluir a renovação, o reajuste é aplicado se a competência do ciclo é a do mês em andamento ou a anterior (como antes, para o mês do calendário); ciclo de mês depois disso só é reconhecido
--     (se os preços já estão atualizados) e entra quando o cálculo do mês é feito.
--   • Aplica agora os ciclos renovados do mês em andamento e do anterior que ainda estavam sem reajuste (as travas da 0167–0169 continuam: preço já atualizado ou alterado em outra proporção não é reajustado).
-- Pode ser rodado de novo sem erro.

create or replace function public._fat_competencia_em_andamento() returns date
language sql stable security definer set search_path = public as $$
  select greatest(date_trunc('month', public.hoje())::date,
                  coalesce((select max(l.competencia) from public.fat_linhas l where l.competencia <= (date_trunc('month', public.hoje()) + interval '1 month')::date), date_trunc('month', public.hoje())::date))
$$;

create or replace function public.fat_reajuste_acompanha_renovacao() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_mes date := public._fat_competencia_em_andamento();
begin
  if tg_op = 'INSERT' then
    if new.competencia between (v_mes - interval '1 month')::date and v_mes then
      perform public._fat_reajuste_aplicar_auto(new.numero_contrato, new.competencia);
    elsif new.competencia > v_mes then
      perform public._fat_reajuste_marcar_se_ja_nos_precos(new.numero_contrato, new.competencia);
    end if;
  else
    if not exists (select 1 from public.vw_renovacao_pipeline y where y.numero_contrato = old.numero_contrato and y.competencia = old.competencia and y.status = 'renovado') then
      perform public._fat_reajuste_desfazer_auto(old.numero_contrato, old.competencia);
    end if;
  end if;
  return null;
end $$;

do $$ begin perform public._fat_reajustes_reconhecer(); perform public._fat_reajustes_pendentes(public._fat_competencia_em_andamento()); end $$;

revoke all on function public._fat_competencia_em_andamento() from public, anon, authenticated;
revoke all on function public.fat_reajuste_acompanha_renovacao() from public, anon, authenticated;
notify pgrst, 'reload schema';
select public.registrar_versao(171, 'reajuste_no_mes_em_andamento');

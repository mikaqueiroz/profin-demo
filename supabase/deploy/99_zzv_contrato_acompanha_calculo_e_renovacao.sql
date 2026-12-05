-- ProFin — atualização 0174 (o contrato acompanha o cálculo e a renovação: aba Atualizações, valor e vigência do contrato). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0174 — O que se faz no cálculo de faturamento e na renovação passa a refletir no contrato.
--   • fn_contrato_atualizacoes(contrato): linha do tempo de tudo o que mudou no contrato pelo cálculo e pelos módulos ligados a ele — serviços criados/alterados/cancelados (preço, faixa, kit, desconto,
--     modo, status), unidades vinculadas, reajuste da renovação aplicado (ou reconhecido como já nos preços), etapas da renovação concluídas e ajustes do mês (geral e por serviço), com data e quem fez.
--     A aba “Atualizações” da ficha do contrato mostra essa lista.
--   • Dados do contrato: ao concluir “valores no Omie” na renovação, o valor mensal e a vigência final do contrato (contratos) passam a ser o valor novo e a nova vigência do ciclo, em vez de esperar a
--     próxima importação do Omie. O valor só é trocado se o contrato ainda está no valor de antes da renovação (valor já atualizado ou alterado por outro caminho não é sobrescrito). Reabrir a etapa devolve o valor e a vigência anteriores.
--     Vale só o ciclo mais recente do contrato e dos últimos 12 meses (como nos contratos anuais, 0166).
--     Com isso a planilha “somente novos e alterados” para o Omie já sai com a vigência e os valores novos (ela compara o conteúdo de hoje com o último envio).
-- Aplica já a última renovação (dos últimos 12 meses) de cada contrato com o valor novo congelado. Pode ser rodado de novo sem erro.

create or replace function public.fn_contrato_atualizacoes(p_numero text)
returns table (em timestamptz, tipo text, titulo text, detalhe text, por text, origem text)
language sql stable as $$
  select x.em, x.tipo, x.titulo, x.detalhe, x.por, x.origem from (
    select h.em, 'servico'::text as tipo,
           (case h.acao when 'criado' then 'Serviço cadastrado' else 'Serviço alterado' end) || ' · ' || coalesce(i.produto, i.codigo_produto, 'serviço') || coalesce(' · unidade ' || nullif(i.unidade, ''), '') as titulo,
           (select string_agg(k.key || ': ' || coalesce(k.value ->> 'de', '—') || ' → ' || coalesce(k.value ->> 'para', '—'), '; ' order by k.key) from jsonb_each(h.mudancas) k) as detalhe,
           h.por_nome as por, h.origem
      from public.fat_itens_historico h join public.fat_itens i on i.id = h.item_id
     where i.contrato = p_numero
    union all
    select c.criado_em, 'servico', 'Serviço cancelado · ' || coalesce(c.produto, c.codigo_produto), c.motivo || coalesce(' · ' || nullif(c.observacao, ''), ''), p.nome, 'profin'
      from public.contrato_servico_cancelamentos c left join public.profiles p on p.id = c.criado_por
     where c.contrato = p_numero
    union all
    select u.vinculado_em, 'unidade',
           'Unidade vinculada ao contrato · ' || coalesce((select max(s.unidade) from public.fat_uso s where s.cod_empresa = u.cod_empresa and s.cod_unidade = u.cod_unidade), 'unidade ' || u.cod_unidade),
           'empresa ' || u.cod_empresa || ' · unidade ' || u.cod_unidade, p.nome, 'profin'
      from public.fat_unidade_contrato u left join public.profiles p on p.id = u.vinculado_por
     where u.contrato = p_numero
    union all
    select r.aplicado_em, 'reajuste',
           case when r.somente_marcado then 'Reajuste da renovação de ' || to_char(r.ciclo_competencia, 'MM/YYYY') || ': preços já estavam atualizados'
                else 'Reajuste da renovação de ' || to_char(r.ciclo_competencia, 'MM/YYYY') || ' aplicado nos preços' end,
           'fator ' || to_char(r.fator, 'FM990D000000') || case when r.somente_marcado then '' else ' · ' || r.itens::text || ' serviço(s)' end,
           coalesce(r.aplicado_por_nome, '—'), case when r.automatico then 'automático' else 'profin' end
      from public.fat_reajustes_aplicados r
     where r.contrato = p_numero
    union all
    select f.feita_em, 'renovacao', 'Renovação de ' || to_char(f.competencia, 'MM/YYYY') || ': etapa “' || coalesce(g.nome, f.etapa) || '” concluída', null, p.nome, f.origem
      from public.renovacao_etapas_feitas f left join public.renovacao_regua g on g.id = f.etapa left join public.profiles p on p.id = f.feita_por
     where f.numero_contrato = p_numero
    union all
    select a.em, 'ajuste', 'Ajuste geral do contrato em ' || to_char(a.competencia, 'MM/YYYY') || ': R$ ' || public.fat_brl(a.valor), a.motivo, p.nome, 'profin'
      from public.fat_ajuste_contrato a left join public.profiles p on p.id = a.por
     where a.contrato = p_numero
    union all
    select a.em, 'ajuste', 'Ajuste do serviço ' || a.codigo_produto || ' em ' || to_char(a.competencia, 'MM/YYYY') || ': R$ ' || public.fat_brl(a.valor), a.motivo, p.nome, 'profin'
      from public.fat_ajuste_servico a left join public.profiles p on p.id = a.por
     where a.contrato = p_numero
  ) x
  order by x.em desc nulls last
  limit 300
$$;

-- Aplica o valor novo e a nova vigência de um ciclo de renovação no contrato. Devolve se aplicou.
create or replace function public._contrato_aplicar_renovacao(p_contrato text, p_comp date) returns boolean
language plpgsql security definer set search_path = public as $$
declare c public.renovacao_ciclos;
begin
  select * into c from public.renovacao_ciclos where numero_contrato = p_contrato and competencia = p_comp;
  if not found or c.valor_novo_aplicado is null then return false; end if;
  if p_comp < (date_trunc('month', public.hoje()) - interval '12 months')::date then return false; end if;
  if exists (select 1 from public.renovacao_ciclos x where x.numero_contrato = p_contrato and x.competencia > p_comp and x.valor_novo_aplicado is not null) then return false; end if;
  update public.contratos k set
         -- só troca o valor se o contrato ainda está no valor de antes da renovação (se já mudou — Omie atualizado, outro ajuste —, não sobrescreve)
         valor_mensal = case when k.valor_mensal is null or abs(k.valor_mensal - c.valor_antigo) < 0.005 then c.valor_novo_aplicado else k.valor_mensal end,
         vigencia_final = case when c.nova_vigencia is not null and (k.vigencia_final is null or c.nova_vigencia > k.vigencia_final) then c.nova_vigencia else k.vigencia_final end
   where k.numero = p_contrato;
  return true;
end $$;

create or replace function public.contrato_acompanha_renovacao() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'UPDATE' and old.valor_novo_aplicado is not null and new.valor_novo_aplicado is null then
    -- reabriu a etapa: o contrato volta ao valor e à vigência de antes (se ninguém os mudou depois)
    update public.contratos k set
           valor_mensal = case when k.valor_mensal = old.valor_novo_aplicado then new.valor_antigo else k.valor_mensal end,
           vigencia_final = case when old.nova_vigencia is not null and k.vigencia_final = old.nova_vigencia then new.vigencia_final_original else k.vigencia_final end
     where k.numero = new.numero_contrato;
  elsif new.valor_novo_aplicado is not null then
    perform public._contrato_aplicar_renovacao(new.numero_contrato, new.competencia);
  end if;
  return null;
end $$;

drop trigger if exists trg_contrato_acompanha_renovacao on public.renovacao_ciclos;
create trigger trg_contrato_acompanha_renovacao after insert or update of valor_novo_aplicado, nova_vigencia on public.renovacao_ciclos for each row execute function public.contrato_acompanha_renovacao();

-- Aplica agora a última renovação (dos últimos 12 meses) de cada contrato com o valor novo já congelado.
do $$
declare r record;
begin
  for r in
    select distinct on (c.numero_contrato) c.numero_contrato, c.competencia
      from public.renovacao_ciclos c
     where c.valor_novo_aplicado is not null and c.competencia >= (date_trunc('month', public.hoje()) - interval '12 months')::date
     order by c.numero_contrato, c.competencia desc
  loop
    perform public._contrato_aplicar_renovacao(r.numero_contrato, r.competencia);
  end loop;
end $$;

grant execute on function public.fn_contrato_atualizacoes(text) to authenticated;
revoke all on function public._contrato_aplicar_renovacao(text, date) from public, anon, authenticated;
revoke all on function public.contrato_acompanha_renovacao() from public, anon, authenticated;
notify pgrst, 'reload schema';
select public.registrar_versao(174, 'contrato_acompanha_calculo_e_renovacao');

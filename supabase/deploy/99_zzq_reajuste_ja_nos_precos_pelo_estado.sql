-- ProFin — atualização 0169 (o reajuste já nos preços é reconhecido também pelo estado atual do cadastro). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0169 — O reajuste já nos preços também é reconhecido pelo estado atual do cadastro, não só pelo histórico de alterações.
-- Na 0168 o reconhecimento dependia de haver, no histórico do item, uma alteração de preço na proporção do reajuste depois da abertura da renovação. Preço que já estava no valor novo
-- sem esse registro (cadastro carregado já atualizado, item recriado, alteração anterior à abertura) continuava com o alerta "reajuste não aplicado" e os botões.
-- Agora, se a soma dos valores fixos recorrentes dos itens ativos e suspensos do contrato já é o valor novo da renovação (e não o antigo), o ciclo é reconhecido como "já está nos preços".
-- Varre agora os ciclos pendentes. Pode ser rodado de novo sem erro.

-- Reconhece um ciclo renovado cujos preços já refletem o reajuste. Devolve se registrou.
create or replace function public._fat_reajuste_marcar_se_ja_nos_precos(p_contrato text, p_comp date) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  x record; v_f numeric; v_desde timestamptz; v_fixo numeric; v_hist boolean;
  v_campos text[] := array['valor_fixo', 'placa_fixo', 'kit_valor', 'fx1_valor', 'fx2_valor', 'fx3_valor', 'fx4_valor', 'fx5_valor'];
begin
  select y.competencia, y.status, y.valor_antigo, y.valor_novo, y.vigencia_final_original, c.aberto_em into x
    from public.vw_renovacao_pipeline y join public.renovacao_ciclos c on c.numero_contrato = y.numero_contrato and c.competencia = y.competencia
   where y.numero_contrato = p_contrato and y.competencia = date_trunc('month', p_comp)::date;
  if not found or x.status <> 'renovado' or x.valor_antigo is null or x.valor_antigo <= 0 or x.valor_novo is null then return false; end if;
  v_f := x.valor_novo / x.valor_antigo;
  if abs(v_f - 1) <= 0.000001 then return false; end if;
  if exists (select 1 from public.fat_reajustes_aplicados a where a.contrato = p_contrato and a.ciclo_competencia = x.competencia) then return false; end if;
  v_desde := least(x.aberto_em, (x.vigencia_final_original - 120)::timestamptz);
  v_hist := exists (
    select 1 from public.fat_itens_historico h
      join public.fat_itens i on i.id = h.item_id
      cross join lateral jsonb_each(h.mudancas) m
     where i.contrato = p_contrato and h.acao = 'alterado' and h.em > v_desde and m.key = any (v_campos)
       and jsonb_typeof(m.value -> 'de') = 'number' and jsonb_typeof(m.value -> 'para') = 'number'
       and (m.value ->> 'de')::numeric > 0
       and abs((m.value ->> 'para')::numeric / (m.value ->> 'de')::numeric - v_f) <= 0.005
       and not exists (select 1 from public.fat_reajustes_marcas mk where mk.contrato = p_contrato and mk.em = h.em)
  );
  -- pelo estado atual: os valores fixos recorrentes do contrato já somam o valor novo da renovação (e não o antigo), mesmo sem registro de alteração no histórico
  select sum(i.valor_fixo) into v_fixo from public.fat_itens i where i.contrato = p_contrato and i.status in ('ATIVO', 'SUSPENSO') and i.valor_fixo is not null and i.pontual_em is null;
  if not v_hist and not (v_fixo is not null and abs(v_fixo - x.valor_novo) <= 0.02 and abs(v_fixo - x.valor_antigo) > 0.02) then return false; end if;
  insert into public.fat_reajustes_aplicados (contrato, ciclo_competencia, fator, itens, somente_marcado, aplicado_por_nome, automatico)
  values (p_contrato, x.competencia, round(v_f, 6), 0, true, 'Automático (os preços já estavam atualizados)', true)
  on conflict do nothing;
  return true;
end $$;

-- Aplica o reajuste de um ciclo renovado (como na 0168), com o registro gravado antes da alteração dos preços.
create or replace function public._fat_reajuste_aplicar_auto(p_contrato text, p_comp date) returns text
language plpgsql security definer set search_path = public as $$
declare
  x record; v_f numeric; v_desde timestamptz; v_antes jsonb; v_n int := 0;
  v_campos text[] := array['valor_fixo', 'placa_fixo', 'kit_valor', 'fx1_valor', 'fx2_valor', 'fx3_valor', 'fx4_valor', 'fx5_valor'];
begin
  select y.competencia, y.status, y.valor_antigo, y.valor_novo, y.vigencia_final_original, c.aberto_em into x
    from public.vw_renovacao_pipeline y join public.renovacao_ciclos c on c.numero_contrato = y.numero_contrato and c.competencia = y.competencia
   where y.numero_contrato = p_contrato and y.competencia = date_trunc('month', p_comp)::date;
  if not found or x.status <> 'renovado' or x.valor_antigo is null or x.valor_antigo <= 0 or x.valor_novo is null then return null; end if;
  if exists (select 1 from public.fat_reajustes_aplicados a where a.contrato = p_contrato and a.ciclo_competencia = x.competencia) then return null; end if;
  v_f := x.valor_novo / x.valor_antigo;
  if abs(v_f - 1) <= 0.000001 then
    insert into public.fat_reajustes_aplicados (contrato, ciclo_competencia, fator, itens, somente_marcado, aplicado_por_nome, automatico)
    values (p_contrato, x.competencia, 1, 0, true, 'Automático (renovação sem reajuste)', true);
    return 'sem_reajuste';
  end if;
  if public._fat_reajuste_marcar_se_ja_nos_precos(p_contrato, x.competencia) then return 'ja_atualizado'; end if;
  -- preço alterado em outra proporção desde a abertura da renovação: não reajusta, deixa o alerta para a pessoa decidir
  v_desde := least(x.aberto_em, (x.vigencia_final_original - 120)::timestamptz);
  if exists (select 1 from public.fat_itens_historico h join public.fat_itens i on i.id = h.item_id
              where i.contrato = p_contrato and h.acao = 'alterado' and h.em > v_desde and h.mudancas ?| v_campos
                and not exists (select 1 from public.fat_reajustes_marcas m where m.contrato = p_contrato and m.em = h.em)) then return null; end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'valor_fixo', i.valor_fixo, 'placa_fixo', i.placa_fixo, 'kit_valor', i.kit_valor,
           'fx1_valor', i.fx1_valor, 'fx2_valor', i.fx2_valor, 'fx3_valor', i.fx3_valor, 'fx4_valor', i.fx4_valor, 'fx5_valor', i.fx5_valor) order by i.id), '[]'::jsonb)
    into v_antes from public.fat_itens i where i.contrato = p_contrato and i.status in ('ATIVO', 'SUSPENSO');
  insert into public.fat_reajustes_marcas (contrato, em) values (p_contrato, now()) on conflict do nothing;   -- antes da alteração, para o histórico dela não ser tomado por mão de outra pessoa
  -- o registro entra antes da alteração: o histórico dela dispara o reconhecimento do ciclo, que não pode se enxergar como "preço já atualizado"
  insert into public.fat_reajustes_aplicados (contrato, ciclo_competencia, fator, itens, somente_marcado, aplicado_por, aplicado_por_nome, automatico, antes)
  values (p_contrato, x.competencia, round(v_f, 6), 0, false, auth.uid(), 'Automático (renovação concluída)', true, v_antes);
  update public.fat_itens i set
    valor_fixo = round(i.valor_fixo * v_f, 2), placa_fixo = round(i.placa_fixo * v_f, 4), kit_valor = round(i.kit_valor * v_f, 2),
    fx1_valor = round(i.fx1_valor * v_f, 4), fx2_valor = round(i.fx2_valor * v_f, 4), fx3_valor = round(i.fx3_valor * v_f, 4), fx4_valor = round(i.fx4_valor * v_f, 4), fx5_valor = round(i.fx5_valor * v_f, 4),
    editado_em = now(), editado_por = auth.uid()
   where i.contrato = p_contrato and i.status in ('ATIVO', 'SUSPENSO')
     and (i.valor_fixo is not null or i.placa_fixo is not null or i.kit_valor is not null or i.fx1_valor is not null or i.fx2_valor is not null or i.fx3_valor is not null or i.fx4_valor is not null or i.fx5_valor is not null);
  get diagnostics v_n = row_count;
  update public.fat_reajustes_aplicados set itens = v_n where contrato = p_contrato and ciclo_competencia = x.competencia;
  return 'aplicado';
end $$;

do $$ begin perform public._fat_reajustes_reconhecer(); perform public._fat_reajustes_pendentes(public.hoje()); end $$;

revoke all on function public._fat_reajuste_marcar_se_ja_nos_precos(text, date) from public, anon, authenticated;
revoke all on function public._fat_reajuste_aplicar_auto(text, date) from public, anon, authenticated;
notify pgrst, 'reload schema';
select public.registrar_versao(169, 'reajuste_ja_nos_precos_pelo_estado');

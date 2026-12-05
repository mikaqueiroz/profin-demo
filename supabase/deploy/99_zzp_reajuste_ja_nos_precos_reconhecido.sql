-- ProFin — atualização 0168 (o reajuste da renovação que já está nos preços do contrato é reconhecido sozinho, sem alerta nem botão). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0168 — O reajuste da renovação que já está nos preços do contrato é reconhecido sozinho (sem alerta e sem botão).
-- Na 0167 o sistema só deixava de reajustar em dobro quando alguém tinha mexido nos preços, mas o alerta "reajuste não aplicado" e os botões continuavam: era preciso clicar "Já está nos preços"
-- em cada contrato cujo preço o Financeiro já tinha atualizado (por exemplo, as renovações de dezembro).
--   • Detecção: se, depois da abertura da renovação, algum preço do contrato foi alterado na mesma proporção do reajuste (valor novo ÷ valor antigo, com tolerância de 0,5%),
--     o ciclo é registrado como "preços já atualizados" (sem mexer em nenhum valor) e o alerta some. Vale para ciclo renovado do mês anterior em diante, inclusive o de mês futuro.
--   • Quando roda: ao concluir a renovação, ao alterar um preço do contrato (edição ou importação do cadastro) e ao calcular o faturamento do mês; esta migração também varre agora os ciclos pendentes.
--   • Preço alterado em proporção diferente do reajuste continua sem aplicar e com o alerta, para a pessoa decidir.
-- Pode ser rodado de novo sem erro.

-- Reconhece um ciclo renovado cujos preços já refletem o reajuste. Devolve se registrou.
create or replace function public._fat_reajuste_marcar_se_ja_nos_precos(p_contrato text, p_comp date) returns boolean
language plpgsql security definer set search_path = public as $$
declare
  x record; v_f numeric; v_desde timestamptz;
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
  if not exists (
    select 1 from public.fat_itens_historico h
      join public.fat_itens i on i.id = h.item_id
      cross join lateral jsonb_each(h.mudancas) m
     where i.contrato = p_contrato and h.acao = 'alterado' and h.em > v_desde and m.key = any (v_campos)
       and jsonb_typeof(m.value -> 'de') = 'number' and jsonb_typeof(m.value -> 'para') = 'number'
       and (m.value ->> 'de')::numeric > 0
       and abs((m.value ->> 'para')::numeric / (m.value ->> 'de')::numeric - v_f) <= 0.005
       and not exists (select 1 from public.fat_reajustes_marcas mk where mk.contrato = p_contrato and mk.em = h.em)
  ) then return false; end if;
  insert into public.fat_reajustes_aplicados (contrato, ciclo_competencia, fator, itens, somente_marcado, aplicado_por_nome, automatico)
  values (p_contrato, x.competencia, round(v_f, 6), 0, true, 'Automático (os preços já estavam atualizados)', true)
  on conflict do nothing;
  return true;
end $$;

-- Aplica o reajuste de um ciclo renovado (como na 0167), reconhecendo antes o que já está nos preços e marcando a alteração própria antes de fazê-la.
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
  update public.fat_itens i set
    valor_fixo = round(i.valor_fixo * v_f, 2), placa_fixo = round(i.placa_fixo * v_f, 4), kit_valor = round(i.kit_valor * v_f, 2),
    fx1_valor = round(i.fx1_valor * v_f, 4), fx2_valor = round(i.fx2_valor * v_f, 4), fx3_valor = round(i.fx3_valor * v_f, 4), fx4_valor = round(i.fx4_valor * v_f, 4), fx5_valor = round(i.fx5_valor * v_f, 4),
    editado_em = now(), editado_por = auth.uid()
   where i.contrato = p_contrato and i.status in ('ATIVO', 'SUSPENSO')
     and (i.valor_fixo is not null or i.placa_fixo is not null or i.kit_valor is not null or i.fx1_valor is not null or i.fx2_valor is not null or i.fx3_valor is not null or i.fx4_valor is not null or i.fx5_valor is not null);
  get diagnostics v_n = row_count;
  insert into public.fat_reajustes_aplicados (contrato, ciclo_competencia, fator, itens, somente_marcado, aplicado_por, aplicado_por_nome, automatico, antes)
  values (p_contrato, x.competencia, round(v_f, 6), v_n, false, auth.uid(), 'Automático (renovação concluída)', true, v_antes);
  return 'aplicado';
end $$;

-- Desfazer: a marca da própria alteração entra antes dela.
create or replace function public._fat_reajuste_desfazer_auto(p_contrato text, p_comp date) returns boolean
language plpgsql security definer set search_path = public as $$
declare a public.fat_reajustes_aplicados; e jsonb;
begin
  select * into a from public.fat_reajustes_aplicados r where r.contrato = p_contrato and r.ciclo_competencia = date_trunc('month', p_comp)::date and r.automatico;
  if not found then return false; end if;
  if not a.somente_marcado and a.antes is not null then
    insert into public.fat_reajustes_marcas (contrato, em) values (p_contrato, now()) on conflict do nothing;
    for e in select x from jsonb_array_elements(a.antes) x loop
      update public.fat_itens i set
        valor_fixo = case when i.valor_fixo is not distinct from round((e ->> 'valor_fixo')::numeric * a.fator, 2) then (e ->> 'valor_fixo')::numeric else i.valor_fixo end,
        placa_fixo = case when i.placa_fixo is not distinct from round((e ->> 'placa_fixo')::numeric * a.fator, 4) then (e ->> 'placa_fixo')::numeric else i.placa_fixo end,
        kit_valor  = case when i.kit_valor  is not distinct from round((e ->> 'kit_valor')::numeric * a.fator, 2)  then (e ->> 'kit_valor')::numeric  else i.kit_valor end,
        fx1_valor  = case when i.fx1_valor  is not distinct from round((e ->> 'fx1_valor')::numeric * a.fator, 4)  then (e ->> 'fx1_valor')::numeric  else i.fx1_valor end,
        fx2_valor  = case when i.fx2_valor  is not distinct from round((e ->> 'fx2_valor')::numeric * a.fator, 4)  then (e ->> 'fx2_valor')::numeric  else i.fx2_valor end,
        fx3_valor  = case when i.fx3_valor  is not distinct from round((e ->> 'fx3_valor')::numeric * a.fator, 4)  then (e ->> 'fx3_valor')::numeric  else i.fx3_valor end,
        fx4_valor  = case when i.fx4_valor  is not distinct from round((e ->> 'fx4_valor')::numeric * a.fator, 4)  then (e ->> 'fx4_valor')::numeric  else i.fx4_valor end,
        fx5_valor  = case when i.fx5_valor  is not distinct from round((e ->> 'fx5_valor')::numeric * a.fator, 4)  then (e ->> 'fx5_valor')::numeric  else i.fx5_valor end,
        editado_em = now(), editado_por = auth.uid()
       where i.id = (e ->> 'id')::bigint;
    end loop;
  end if;
  delete from public.fat_reajustes_aplicados r where r.contrato = a.contrato and r.ciclo_competencia = a.ciclo_competencia;
  return true;
end $$;

-- Reconhece, de todos os ciclos renovados do mês anterior em diante (inclusive de meses futuros), os que já estão nos preços.
create or replace function public._fat_reajustes_reconhecer(p_contrato text default null) returns int
language plpgsql security definer set search_path = public as $$
declare r record; v_n int := 0;
begin
  for r in select y.numero_contrato, y.competencia from public.vw_renovacao_pipeline y
            where y.status = 'renovado' and y.competencia >= (date_trunc('month', public.hoje()) - interval '1 month')::date
              and (p_contrato is null or y.numero_contrato = p_contrato)
              and not exists (select 1 from public.fat_reajustes_aplicados a where a.contrato = y.numero_contrato and a.ciclo_competencia = y.competencia)
            order by y.numero_contrato, y.competencia loop
    if public._fat_reajuste_marcar_se_ja_nos_precos(r.numero_contrato, r.competencia) then v_n := v_n + 1; end if;
  end loop;
  return v_n;
end $$;

-- Quando as etapas mudam: concluir reconhece (qualquer mês) ou aplica (mês que já chegou); reabrir desfaz.
create or replace function public.fat_reajuste_acompanha_renovacao() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_hoje date := date_trunc('month', public.hoje())::date;
begin
  if tg_op = 'INSERT' then
    if new.competencia between (v_hoje - interval '1 month')::date and v_hoje then
      perform public._fat_reajuste_aplicar_auto(new.numero_contrato, new.competencia);
    elsif new.competencia > v_hoje then
      perform public._fat_reajuste_marcar_se_ja_nos_precos(new.numero_contrato, new.competencia);
    end if;
  else
    if not exists (select 1 from public.vw_renovacao_pipeline y where y.numero_contrato = old.numero_contrato and y.competencia = old.competencia and y.status = 'renovado') then
      perform public._fat_reajuste_desfazer_auto(old.numero_contrato, old.competencia);
    end if;
  end if;
  return null;
end $$;

-- Quando um preço do contrato muda (edição ou importação do cadastro): o reajuste pode já ter sido feito à mão.
create or replace function public.fat_reajuste_detecta_preco() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_contrato text;
begin
  if new.acao <> 'alterado' or not (new.mudancas ?| array['valor_fixo', 'placa_fixo', 'kit_valor', 'fx1_valor', 'fx2_valor', 'fx3_valor', 'fx4_valor', 'fx5_valor']) then return null; end if;
  select i.contrato into v_contrato from public.fat_itens i where i.id = new.item_id;
  if v_contrato is not null then perform public._fat_reajustes_reconhecer(v_contrato); end if;
  return null;
end $$;

drop trigger if exists trg_fat_reajuste_detecta_preco on public.fat_itens_historico;
create trigger trg_fat_reajuste_detecta_preco after insert on public.fat_itens_historico for each row execute function public.fat_reajuste_detecta_preco();

-- Varre agora os ciclos pendentes: primeiro o que já está nos preços, depois aplica o que falta nos meses que já chegaram.
do $$ begin perform public._fat_reajustes_reconhecer(); perform public._fat_reajustes_pendentes(public.hoje()); end $$;

revoke all on function public._fat_reajuste_marcar_se_ja_nos_precos(text, date) from public, anon, authenticated;
revoke all on function public._fat_reajuste_aplicar_auto(text, date) from public, anon, authenticated;
revoke all on function public._fat_reajuste_desfazer_auto(text, date) from public, anon, authenticated;
revoke all on function public._fat_reajustes_reconhecer(text) from public, anon, authenticated;
revoke all on function public.fat_reajuste_acompanha_renovacao() from public, anon, authenticated;
revoke all on function public.fat_reajuste_detecta_preco() from public, anon, authenticated;
notify pgrst, 'reload schema';
select public.registrar_versao(168, 'reajuste_ja_nos_precos_reconhecido');

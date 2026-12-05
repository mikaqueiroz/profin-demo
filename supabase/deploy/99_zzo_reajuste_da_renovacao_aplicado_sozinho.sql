-- ProFin — atualização 0167 (o reajuste da renovação é aplicado sozinho nos preços do contrato, no mês da renovação). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0167 — O reajuste da renovação passa a ser aplicado sozinho nos preços do contrato (cadastro de serviços do faturamento).
-- Antes era um botão ("Aplicar reajuste de X%") que alguém tinha de lembrar de clicar em cada contrato renovado; sem o clique o faturamento saía com o preço antigo.
-- Agora, quando o ciclo fica "renovado" (todas as etapas concluídas) o valor novo ÷ valor antigo é aplicado em todos os itens ativos e suspensos do contrato
-- (valor fixo, valor por placa, kit e faixas), exatamente como o botão fazia — e o botão passa a ser só a saída manual para o que o sistema deixou de fora.
--   • Quando aplica: na hora em que a última etapa é concluída, se o mês da renovação já chegou (competência do ciclo = mês atual ou o anterior). Renovação concluída com antecedência
--     (ciclo de dezembro fechado em novembro) NÃO muda o preço de novembro: o reajuste entra sozinho quando o cálculo de faturamento do mês do ciclo é feito (fat_calcular).
--   • O que o sistema não aplica sozinho: contrato cujos preços já foram alterados depois da abertura da renovação (alguém já atualizou os preços: aplicar de novo seria reajustar em dobro).
--     O alerta "reajuste não aplicado" continua nesse contrato, com os botões "Aplicar reajuste" e "Já está nos preços".
--   • Reabrir uma etapa (o ciclo deixa de estar renovado) desfaz o reajuste automático: cada preço volta ao valor de antes, se ninguém o tiver mexido depois.
--   • Todo preço alterado fica no histórico do item (origem ProFin) e o registro do reajuste mostra que foi automático.
-- Aplica já nos ciclos renovados do mês atual e do anterior que ainda estavam sem reajuste. Pode ser rodado de novo sem erro.

alter table public.fat_reajustes_aplicados add column if not exists automatico boolean not null default false;
alter table public.fat_reajustes_aplicados add column if not exists antes jsonb;   -- preços de cada item antes do reajuste automático (para desfazer)

-- Marca o instante de cada alteração de preço feita pelo próprio reajuste automático (aplicar ou desfazer), para não confundi-la com alteração de outra pessoa
create table if not exists public.fat_reajustes_marcas (
  contrato text not null,
  em       timestamptz not null,
  primary key (contrato, em)
);
alter table public.fat_reajustes_marcas enable row level security;
drop policy if exists fat_reajustes_marcas_select on public.fat_reajustes_marcas;
create policy fat_reajustes_marcas_select on public.fat_reajustes_marcas for select to authenticated using ((select public.is_member()));

-- Aplica o reajuste de um ciclo renovado. Devolve 'aplicado', 'sem_reajuste' ou null quando não aplicou (ciclo não renovado, já aplicado ou preços já mexidos).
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
  -- alguém já alterou os preços deste contrato desde a abertura da renovação: não reajusta em dobro, deixa o alerta para a pessoa decidir
  v_desde := least(x.aberto_em, (x.vigencia_final_original - 120)::timestamptz);
  if exists (select 1 from public.fat_itens_historico h join public.fat_itens i on i.id = h.item_id
              where i.contrato = p_contrato and h.acao = 'alterado' and h.em > v_desde and h.mudancas ?| v_campos
                and not exists (select 1 from public.fat_reajustes_marcas m where m.contrato = p_contrato and m.em = h.em)) then return null; end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'valor_fixo', i.valor_fixo, 'placa_fixo', i.placa_fixo, 'kit_valor', i.kit_valor,
           'fx1_valor', i.fx1_valor, 'fx2_valor', i.fx2_valor, 'fx3_valor', i.fx3_valor, 'fx4_valor', i.fx4_valor, 'fx5_valor', i.fx5_valor) order by i.id), '[]'::jsonb)
    into v_antes from public.fat_itens i where i.contrato = p_contrato and i.status in ('ATIVO', 'SUSPENSO');
  update public.fat_itens i set
    valor_fixo = round(i.valor_fixo * v_f, 2), placa_fixo = round(i.placa_fixo * v_f, 4), kit_valor = round(i.kit_valor * v_f, 2),
    fx1_valor = round(i.fx1_valor * v_f, 4), fx2_valor = round(i.fx2_valor * v_f, 4), fx3_valor = round(i.fx3_valor * v_f, 4), fx4_valor = round(i.fx4_valor * v_f, 4), fx5_valor = round(i.fx5_valor * v_f, 4),
    editado_em = now(), editado_por = auth.uid()
   where i.contrato = p_contrato and i.status in ('ATIVO', 'SUSPENSO')
     and (i.valor_fixo is not null or i.placa_fixo is not null or i.kit_valor is not null or i.fx1_valor is not null or i.fx2_valor is not null or i.fx3_valor is not null or i.fx4_valor is not null or i.fx5_valor is not null);
  get diagnostics v_n = row_count;
  insert into public.fat_reajustes_marcas (contrato, em) values (p_contrato, now()) on conflict do nothing;
  insert into public.fat_reajustes_aplicados (contrato, ciclo_competencia, fator, itens, somente_marcado, aplicado_por, aplicado_por_nome, automatico, antes)
  values (p_contrato, x.competencia, round(v_f, 6), v_n, false, auth.uid(), 'Automático (renovação concluída)', true, v_antes);
  return 'aplicado';
end $$;

-- Desfaz o reajuste automático de um ciclo que deixou de estar renovado: cada preço volta ao de antes, se ainda for o que o reajuste gravou.
create or replace function public._fat_reajuste_desfazer_auto(p_contrato text, p_comp date) returns boolean
language plpgsql security definer set search_path = public as $$
declare a public.fat_reajustes_aplicados; e jsonb;
begin
  select * into a from public.fat_reajustes_aplicados r where r.contrato = p_contrato and r.ciclo_competencia = date_trunc('month', p_comp)::date and r.automatico;
  if not found then return false; end if;
  if not a.somente_marcado and a.antes is not null then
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
    insert into public.fat_reajustes_marcas (contrato, em) values (p_contrato, now()) on conflict do nothing;
  end if;
  delete from public.fat_reajustes_aplicados r where r.contrato = a.contrato and r.ciclo_competencia = a.ciclo_competencia;
  return true;
end $$;

-- Os ciclos renovados cujo mês chegou (ciclo do mês anterior até o do mês pedido) e ainda sem reajuste.
create or replace function public._fat_reajustes_pendentes(p_competencia date) returns int
language plpgsql security definer set search_path = public as $$
declare r record; v_m date := date_trunc('month', p_competencia)::date; v_n int := 0;
begin
  for r in select y.numero_contrato, y.competencia from public.vw_renovacao_pipeline y
            where y.status = 'renovado' and y.competencia between (v_m - interval '1 month')::date and v_m
              and not exists (select 1 from public.fat_reajustes_aplicados a where a.contrato = y.numero_contrato and a.ciclo_competencia = y.competencia)
            order by y.numero_contrato loop
    if public._fat_reajuste_aplicar_auto(r.numero_contrato, r.competencia) = 'aplicado' then v_n := v_n + 1; end if;
  end loop;
  return v_n;
end $$;

-- Quando as etapas mudam: concluir a última aplica (se o mês da renovação já chegou); reabrir uma desfaz.
create or replace function public.fat_reajuste_acompanha_renovacao() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_hoje date := date_trunc('month', public.hoje())::date; v_comp date; v_contrato text;
begin
  if tg_op = 'INSERT' then
    if new.competencia between (v_hoje - interval '1 month')::date and v_hoje then
      perform public._fat_reajuste_aplicar_auto(new.numero_contrato, new.competencia);
    end if;
  else
    v_contrato := old.numero_contrato; v_comp := old.competencia;
    if not exists (select 1 from public.vw_renovacao_pipeline y where y.numero_contrato = v_contrato and y.competencia = v_comp and y.status = 'renovado') then
      perform public._fat_reajuste_desfazer_auto(v_contrato, v_comp);
    end if;
  end if;
  return null;
end $$;

drop trigger if exists trg_fat_reajuste_acompanha_renovacao on public.renovacao_etapas_feitas;
create trigger trg_fat_reajuste_acompanha_renovacao after insert or delete on public.renovacao_etapas_feitas for each row execute function public.fat_reajuste_acompanha_renovacao();

-- O cálculo do faturamento aplica antes o reajuste dos ciclos renovados do mês (inclusive os fechados com antecedência).
do $$
begin
  if to_regprocedure('public._fat_calcular_base(date)') is null then
    alter function public.fat_calcular(date) rename to _fat_calcular_base;
  end if;
end $$;

create or replace function public.fat_calcular(p_competencia date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_n int := 0; r jsonb;
begin
  if public.has_role('admin', 'analista') then v_n := public._fat_reajustes_pendentes(p_competencia); end if;
  r := public._fat_calcular_base(p_competencia);
  return case when v_n > 0 and jsonb_typeof(r) = 'object' then r || jsonb_build_object('reajustes_aplicados', v_n) else r end;
end $$;

-- Aplica agora os ciclos renovados do mês atual e do anterior que ficaram sem reajuste.
do $$ begin perform public._fat_reajustes_pendentes(public.hoje()); end $$;

revoke all on function public._fat_calcular_base(date) from public, anon, authenticated;
revoke all on function public._fat_reajuste_aplicar_auto(text, date) from public, anon, authenticated;
revoke all on function public._fat_reajuste_desfazer_auto(text, date) from public, anon, authenticated;
revoke all on function public._fat_reajustes_pendentes(date) from public, anon, authenticated;
revoke all on function public.fat_reajuste_acompanha_renovacao() from public, anon, authenticated;
grant execute on function public.fat_calcular(date) to authenticated;
notify pgrst, 'reload schema';
select public.registrar_versao(167, 'reajuste_da_renovacao_aplicado_sozinho');

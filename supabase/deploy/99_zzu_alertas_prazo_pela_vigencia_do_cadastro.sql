-- ProFin — atualização 0173 (alertas e abertura de ciclos de renovação respeitam a vigência final do cadastro do contrato). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0173 — Alertas e abertura de ciclos de renovação respeitam a vigência final do cadastro do contrato.
-- Contratos cuja vigência final no cadastro (Omie) está bem adiante (ex.: 10/10/2027, 01/12/2027) apareciam em “Alertas de prazo” como “Renovação não aberta”, com 5 dias para vencer:
-- o fim de prazo calculado (vigência inicial + prazo inicial padrão de 12 meses) caía em novembro/2026 e o do mês atual alertava sempre, mesmo com a vigência final prorrogada.
--   • data de renovação do alerta “não aberta” = a mais tardia entre o fim de prazo calculado e a vigência final do cadastro; só alerta quando essa data já chegou (mês atual ou anterior) e ainda não há ciclo;
--   • abrir_ciclos_renovacao: não abre ciclo de contrato cuja vigência final do cadastro é depois do mês do ciclo; e abre no mês da vigência final quando ela cai nele.
-- Ciclos já abertos não mudam. Pode ser rodado de novo sem erro.

create or replace view public.vw_renovacao_alertas_prazo with (security_invoker = true) as
with base as (
  select v.numero_contrato, v.cnpj, v.cliente, v.carteira, v.modelo_renovacao, v.competencia, v.vigencia_final_original as vigencia_final,
         v.status, v.etapa_atual, v.valor_antigo, v.indice, v.total_obrigatorias, v.total_feitas,
         array(select r.id from public.renovacao_regua r where r.so_aditivo and r.id = any (v.obrigatorias) and not (r.id = any (v.concluidas)) order by r.ordem) as aditivo_pendente,
         v.omie_vigencia_final as vigencia_omie
    from public.vw_renovacao_pipeline v
   where v.status <> 'renovado' and v.situacao_contrato = 'Ativo'
     -- contrato novo: o prazo inicial (vigência inicial + prazo_inicial_meses) ainda não chegou ao mês deste ciclo
     and not exists (select 1 from public.contratos kv where kv.numero = v.numero_contrato and kv.vigencia_inicial is not null and date_trunc('month', (kv.vigencia_inicial + make_interval(months => kv.prazo_inicial_meses))::date) > v.competencia)
     -- renovação de mês anterior que o Omie já prorrogou: prorrogação automática, sem alerta (o ciclo do mês atual segue alertando)
     and not (v.competencia < date_trunc('month', public.hoje())::date and v.omie_vigencia_final is not null and date_trunc('month', v.omie_vigencia_final) > v.competencia)
     -- só o prazo inicial: renovação anterior ainda em aberto = este é prorrogação
     and not exists (select 1 from public.vw_renovacao_pipeline y where y.numero_contrato = v.numero_contrato and y.status <> 'renovado' and y.competencia < v.competencia)
  union all
  -- contrato ativo cujo fim de prazo chegou (mês atual ou anterior) e que nem teve a renovação aberta
  select k.numero, k.cnpj, coalesce(c.nome_fantasia, c.razao_social), r.carteira, p.modelo_renovacao,
         date_trunc('month', dr.d)::date, dr.d, 'nao_aberta', null, k.valor_mensal, p.indice, null::bigint, null::bigint,
         case when p.modelo_renovacao = 'Aditivo' then array(select g.id from public.renovacao_regua g where g.so_aditivo order by g.ordem) else '{}'::text[] end,
         k.vigencia_final
    from public.contratos k
    join public.vw_contrato_fim_de_prazo f on f.numero = k.numero
    -- data de renovação: a mais tardia entre o fim de prazo calculado e a vigência final do cadastro do contrato (contrato com vigência final longe não está para renovar)
    cross join lateral (select greatest(f.fim_prazo, k.vigencia_final) as d) dr
    join public.clientes c on c.cnpj = k.cnpj
    left join public.vw_clientes_resumo r on r.cnpj = k.cnpj
    left join public.renovacao_perfil p on p.numero_contrato = k.numero
   where k.situacao = 'Ativo'
     and dr.d >= to_date(public.param('renovacao_perda_ganho_desde')::int::text, 'YYYYMMDD')
     and date_trunc('month', dr.d) <= date_trunc('month', public.hoje())
     and not coalesce(p.isento_renovacao, false)
     and not exists (select 1 from public.renovacao_ciclos x where x.numero_contrato = k.numero and x.competencia = date_trunc('month', dr.d)::date)
     -- só o prazo inicial: com renovação anterior em aberto, este fim de prazo é prorrogação
     and not exists (select 1 from public.vw_renovacao_pipeline y where y.numero_contrato = k.numero and y.status <> 'renovado' and y.competencia < date_trunc('month', dr.d)::date)
)
select b.numero_contrato, b.cnpj, b.cliente, b.carteira, b.modelo_renovacao, (b.modelo_renovacao = 'Aditivo') as precisa_aditivo,
       b.competencia, b.vigencia_final,
       ((b.competencia + interval '1 month')::date - 1)                           as prazo,
       (((b.competencia + interval '1 month')::date - 1) - public.hoje())          as dias_restantes,
       case when ((b.competencia + interval '1 month')::date - 1) < public.hoje()                                              then 'vencido'
            when ((b.competencia + interval '1 month')::date - 1) - public.hoje() <= public.param('renovacao_alerta_critico_dias') then 'critico'
            when ((b.competencia + interval '1 month')::date - 1) - public.hoje() <= public.param('renovacao_alerta_atencao_dias') then 'atencao'
            else 'no_prazo' end                                                    as nivel,
       b.status, g.nome as etapa_atual, b.etapa_atual as etapa_atual_id, b.total_obrigatorias, b.total_feitas,
       b.aditivo_pendente, coalesce(array_length(b.aditivo_pendente, 1), 0) > 0 as aditivo_pendente_sim,
       b.valor_antigo, b.indice,
       case when date_trunc('month', b.vigencia_omie) > b.competencia then b.vigencia_omie end as prorrogada_ate,
       (b.vigencia_final - coalesce(k.aviso_dias, public.param('reajuste_manual_aviso_dias')::int))                               as avisar_ate,
       (public.hoje() >= b.vigencia_final - coalesce(k.aviso_dias, public.param('reajuste_manual_aviso_dias')::int))             as em_aviso,
       d.proximo_reajuste, d.dias_reajuste
  from base b
  join public.contratos k on k.numero = b.numero_contrato
  left join public.fn_contratos_datas(null) d on d.numero = b.numero_contrato
  left join public.renovacao_regua g on g.id = b.etapa_atual;

grant select on public.vw_renovacao_alertas_prazo to authenticated;

-- Abre os ciclos dos contratos cujo fim de prazo (prazo inicial e prorrogações) ou vigência final do cadastro cai no mês; isentos, contratos com vigência final adiante e contratos com renovação anterior em aberto ficam de fora.
create or replace function public.abrir_ciclos_renovacao(p_competencia date) returns int
language plpgsql security definer set search_path = public as $$
declare
  v_comp date := date_trunc('month', p_competencia)::date;
  n int;
begin
  if auth.uid() is not null and not public.has_role('admin', 'analista') then
    raise exception 'Sem permissão para abrir ciclos de renovação.' using errcode = '42501';
  end if;
  insert into public.renovacao_ciclos (numero_contrato, competencia, vigencia_final_original, valor_antigo, indice, tipo_pagamento, modelo_renovacao)
  select k.numero, v_comp, coalesce(case when date_trunc('month', k.vigencia_final)::date = v_comp then k.vigencia_final end, t.d), k.valor_mensal, p.indice, p.tipo_pagamento, p.modelo_renovacao
    from public.contratos k
    left join public.renovacao_perfil p on p.numero_contrato = k.numero
    cross join lateral (select case when k.vigencia_inicial is not null then (k.vigencia_inicial + make_interval(months => k.prazo_inicial_meses))::date else k.vigencia_final end as fim) pi
    cross join lateral (select min(x.d) as d from (select (pi.fim + make_interval(months => k.renovacao_meses * g))::date as d from generate_series(0, 240) g where pi.fim is not null) x
                         where date_trunc('month', x.d)::date = v_comp) t
   where k.situacao = 'Ativo' and coalesce(case when date_trunc('month', k.vigencia_final)::date = v_comp then k.vigencia_final end, t.d) is not null
     -- a vigência final do cadastro do contrato manda: vigência final depois do mês do ciclo = contrato ainda não está para renovar
     and (k.vigencia_final is null or date_trunc('month', k.vigencia_final)::date <= v_comp)
     and not coalesce(p.isento_renovacao, false)
     and not exists (select 1 from public.vw_renovacao_pipeline y where y.numero_contrato = k.numero and y.status <> 'renovado' and y.competencia < v_comp)
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

grant execute on function public.abrir_ciclos_renovacao(date) to authenticated;
notify pgrst, 'reload schema';
select public.registrar_versao(173, 'alertas_prazo_pela_vigencia_do_cadastro');

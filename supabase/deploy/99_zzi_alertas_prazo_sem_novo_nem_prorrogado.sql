-- ProFin — atualização 0162 (Alertas de prazo da renovação sem contrato novo e sem renovação antiga já prorrogada). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0162 — Alertas de prazo da renovação: sai o que não deveria alertar.
-- Na aba “Alertas de prazo” (e no selo vermelho da aba) apareciam:
--   • contrato NOVO: ciclo de renovação cujo prazo inicial (vigência inicial + prazo_inicial_meses) ainda não chegou ao mês do ciclo;
--   • renovação ANTIGA já prorrogada: ciclo de mês anterior que ficou em aberto e que o Omie já prorrogou (a vigência do Omie passou do mês do ciclo) é prorrogação automática e não alerta mais.
--     O ciclo do mês atual continua alertando mesmo com a vigência já estendida no Omie, e o contrato vencido sem prorrogação segue como “vencido”.
-- Só a view vw_renovacao_alertas_prazo muda (mesmas colunas). Pode ser rodado de novo sem erro.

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
         date_trunc('month', f.fim_prazo)::date, f.fim_prazo, 'nao_aberta', null, k.valor_mensal, p.indice, null::bigint, null::bigint,
         case when p.modelo_renovacao = 'Aditivo' then array(select g.id from public.renovacao_regua g where g.so_aditivo order by g.ordem) else '{}'::text[] end,
         k.vigencia_final
    from public.contratos k
    join public.vw_contrato_fim_de_prazo f on f.numero = k.numero
    join public.clientes c on c.cnpj = k.cnpj
    left join public.vw_clientes_resumo r on r.cnpj = k.cnpj
    left join public.renovacao_perfil p on p.numero_contrato = k.numero
   where k.situacao = 'Ativo'
     and f.fim_prazo >= to_date(public.param('renovacao_perda_ganho_desde')::int::text, 'YYYYMMDD')
     and not coalesce(p.isento_renovacao, false)
     -- fim de prazo de meses anteriores que o Omie já prorrogou = prorrogação automática (sem alerta); o do mês atual sempre alerta
     and (date_trunc('month', f.fim_prazo) = date_trunc('month', public.hoje()) or k.vigencia_final is null or date_trunc('month', k.vigencia_final) <= date_trunc('month', f.fim_prazo))
     and not exists (select 1 from public.renovacao_ciclos x where x.numero_contrato = k.numero and x.competencia = date_trunc('month', f.fim_prazo)::date)
     -- só o prazo inicial: com renovação anterior em aberto, este fim de prazo é prorrogação
     and not exists (select 1 from public.vw_renovacao_pipeline y where y.numero_contrato = k.numero and y.status <> 'renovado' and y.competencia < date_trunc('month', f.fim_prazo)::date)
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
notify pgrst, 'reload schema';
select public.registrar_versao(162, 'alertas_prazo_sem_contrato_novo_nem_prorrogado');

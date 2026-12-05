-- ProFin — atualização 0141 (Renovação de contratos: vale só o prazo inicial; vigências seguintes são prorrogação). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0141 — Renovação de contratos: vale só o prazo inicial; as vigências seguintes são prorrogação.
-- Problema: o mesmo contrato aparecia mais de uma vez em Renovações › Prazos. A renovação de agosto continuava em aberto (aditivo não assinado) e, como o Omie prorrogou a vigência
-- (27/08 → 03/11), o contrato entrava de novo como “Renovação não aberta” em novembro, com o mesmo valor. A regra é: enquanto a renovação do prazo inicial não for concluída, as vigências
-- seguintes são PRORROGAÇÃO (sem assinatura e mantendo os serviços o contrato se renova automaticamente) e não abrem renovação nem alerta novos.
--   • vw_renovacao_alertas_prazo: um alerta por contrato (o do prazo inicial, o mais antigo em aberto); ganha prorrogada_ate = vigência atual do Omie quando já foi prorrogada;
--   • abrir_ciclos_renovacao: não abre ciclo para contrato que ainda tem renovação anterior em aberto.
-- Contrato com a renovação anterior CONCLUÍDA volta a ter alerta e ciclo normalmente no próximo prazo. Pode ser rodado de novo sem erro.

create or replace view public.vw_renovacao_alertas_prazo with (security_invoker = true) as
with base as (
  select v.numero_contrato, v.cnpj, v.cliente, v.carteira, v.modelo_renovacao, v.competencia, v.vigencia_final_original as vigencia_final,
         v.status, v.etapa_atual, v.valor_antigo, v.indice, v.total_obrigatorias, v.total_feitas,
         array(select r.id from public.renovacao_regua r where r.so_aditivo and r.id = any (v.obrigatorias) and not (r.id = any (v.concluidas)) order by r.ordem) as aditivo_pendente,
         v.omie_vigencia_final as vigencia_omie
    from public.vw_renovacao_pipeline v
   where v.status <> 'renovado' and v.situacao_contrato = 'Ativo'
     -- só o prazo inicial: renovação anterior ainda em aberto = este é prorrogação
     and not exists (select 1 from public.vw_renovacao_pipeline y where y.numero_contrato = v.numero_contrato and y.status <> 'renovado' and y.competencia < v.competencia)
  union all
  -- contrato ativo cuja vigência vence no mês (ou já venceu) e que nem teve a renovação aberta
  select k.numero, k.cnpj, coalesce(c.nome_fantasia, c.razao_social), r.carteira, p.modelo_renovacao,
         date_trunc('month', k.vigencia_final)::date, k.vigencia_final, 'nao_aberta', null, k.valor_mensal, p.indice, null::bigint, null::bigint,
         case when p.modelo_renovacao = 'Aditivo' then array(select g.id from public.renovacao_regua g where g.so_aditivo order by g.ordem) else '{}'::text[] end,
         k.vigencia_final
    from public.contratos k
    join public.clientes c on c.cnpj = k.cnpj
    left join public.vw_clientes_resumo r on r.cnpj = k.cnpj
    left join public.renovacao_perfil p on p.numero_contrato = k.numero
   where k.situacao = 'Ativo' and k.vigencia_final is not null
     and date_trunc('month', k.vigencia_final)::date <= date_trunc('month', public.hoje())::date
     and k.vigencia_final >= to_date(public.param('renovacao_perda_ganho_desde')::int::text, 'YYYYMMDD')
     and not coalesce(p.isento_renovacao, false)
     and not exists (select 1 from public.renovacao_ciclos x where x.numero_contrato = k.numero and x.competencia = date_trunc('month', k.vigencia_final)::date)
     -- só o prazo inicial: com renovação anterior em aberto, esta vigência é prorrogação
     and not exists (select 1 from public.vw_renovacao_pipeline y where y.numero_contrato = k.numero and y.status <> 'renovado' and y.competencia < date_trunc('month', k.vigencia_final)::date)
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
       case when b.vigencia_omie > b.vigencia_final then b.vigencia_omie end as prorrogada_ate
  from base b
  left join public.renovacao_regua g on g.id = b.etapa_atual;

-- Isentos não abrem ciclo (0031); contrato com renovação anterior em aberto também não: o novo prazo é prorrogação.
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
  select k.numero, v_comp, k.vigencia_final, k.valor_mensal, p.indice, p.tipo_pagamento, p.modelo_renovacao
    from public.contratos k
    left join public.renovacao_perfil p on p.numero_contrato = k.numero
   where k.situacao = 'Ativo' and k.vigencia_final is not null and date_trunc('month', k.vigencia_final)::date = v_comp
     and not coalesce(p.isento_renovacao, false)
     and not exists (select 1 from public.vw_renovacao_pipeline y where y.numero_contrato = k.numero and y.status <> 'renovado' and y.competencia < v_comp)
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;

grant select on public.vw_renovacao_alertas_prazo to authenticated;
grant execute on function public.abrir_ciclos_renovacao(date) to authenticated;

notify pgrst, 'reload schema';
select public.registrar_versao(141, 'renovacao_so_prazo_inicial');

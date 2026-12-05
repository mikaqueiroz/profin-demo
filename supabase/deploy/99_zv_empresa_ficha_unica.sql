-- ProFin — atualização 0149 (Ficha única da empresa + contratos: cobrança, risco, performance, churn, descontos e datas num só lugar). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0149 — Ficha única da empresa + contrato.
-- A empresa (CNPJ) e seus contratos reúnem num só lugar o que antes ficava espalhado em outras abas: cobrança (régua, vencidos, cartório/assessoria, recuperação
-- judicial, responsável, próximo contato), score de risco, performance (HS, risco financeiro, ciclo de vida, risco de churn), churn, descontos/isenções vigentes,
-- perdas e, por contrato, as datas de renovação e de reajuste, o índice e o modelo de renovação.
-- fn_empresa_unificada(cnpj) devolve tudo em um jsonb, respeitando as permissões de quem consulta (security invoker). Pode ser rodado de novo sem erro.

create or replace function public.fn_empresa_unificada(p_cnpj text) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'cnpj', p_cnpj,
    'contratos', coalesce((
      select jsonb_agg(jsonb_build_object(
               'numero', k.numero, 'situacao', k.situacao, 'valor_mensal', k.valor_mensal, 'vigencia_inicial', k.vigencia_inicial, 'vigencia_final', k.vigencia_final,
               'origem', k.origem, 'fidelidade_meses', k.fidelidade_meses,
               'indice', rp.indice, 'modelo_renovacao', rp.modelo_renovacao, 'tipo_pagamento', rp.tipo_pagamento, 'isento_renovacao', coalesce(rp.isento_renovacao, false),
               'prazo_inicial_fim', d.prazo_inicial_fim, 'em_prazo_inicial', d.em_prazo_inicial, 'proxima_renovacao', d.proxima_renovacao, 'dias_renovacao', d.dias_renovacao,
               'proximo_reajuste', d.proximo_reajuste, 'dias_reajuste', d.dias_reajuste, 'ultimo_reajuste', d.ultimo_reajuste,
               'servicos_ativos', (select count(*) from public.contrato_servicos s where s.contrato = k.numero)
             ) order by (k.situacao = 'Ativo') desc, k.vigencia_inicial desc nulls last, k.numero)
        from public.contratos k
        left join public.renovacao_perfil rp on rp.numero_contrato = k.numero
        left join public.fn_contratos_datas(null) d on d.numero = k.numero
       where k.cnpj = p_cnpj), '[]'::jsonb),
    'mrr', (select coalesce(sum(k.valor_mensal), 0) from public.contratos k where k.cnpj = p_cnpj and k.situacao = 'Ativo'),
    'cobranca', (select to_jsonb(p) - 'notas' - 'marcos' from public.vw_pipeline_clientes p where p.cnpj = p_cnpj),
    'score', (select to_jsonb(s) from public.score_atual s where s.cnpj = p_cnpj),
    'performance', (select to_jsonb(x) || jsonb_build_object('risco_churn', public.fn_risco_churn(x.risco_financeiro, x.hs)) from public.performance_clientes x where x.cnpj = p_cnpj),
    'churn', (select to_jsonb(c) from public.churn_casos c where c.cnpj = p_cnpj),
    'concessoes', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'contrato', c.contrato, 'tipo', c.tipo, 'pct', c.pct, 'desconto_mes', c.desconto_mes, 'mes_inicio', c.mes_inicio, 'mes_fim', c.mes_fim,
                                          'qtd_parcelas', c.qtd_parcelas, 'situacao', c.situacao, 'modulos', c.modulos, 'motivo', c.motivo) order by c.mes_inicio desc, c.id desc)
        from public.vw_concessoes c
       where c.cnpj = p_cnpj
         and (c.situacao in ('aguardando_financeiro', 'aguardando_diretoria', 'aprovada')
              or (c.situacao = 'finalizada' and c.mes_fim >= date_trunc('month', public.hoje())::date))), '[]'::jsonb),
    'perdas', (select jsonb_build_object('qtd', count(*), 'valor', coalesce(sum(v.valor), 0), 'ultima_baixa', max(v.mes_baixa)) from public.vw_perdas v where v.cnpj = p_cnpj)
  )
$$;

grant execute on function public.fn_empresa_unificada(text) to authenticated;

notify pgrst, 'reload schema';
select public.registrar_versao(149, 'empresa_ficha_unica');

-- ProFin 0131 — Regras dos contratos assinados: juros, marcos da régua, multa de fidelidade e aviso de reajuste fora do índice.
--   • juros de mora: o contrato (cláusula 3.5) diz multa de 2% e juros de 1% ao mês pro rata die = 1% ÷ 30 = 0,0333% ao dia; o ProFin usava 0,03% ao dia (10% a menos). Novo valor a partir de 01/11/2026;
--   • marcos da régua: 30 dias de atraso → pode suspender o acesso à plataforma (cláusula 3.6) e 60 dias → pode rescindir o contrato (cláusula 4.4). Aparecem nos marcos do cliente e dos cartões da cobrança;
--   • multa de fidelidade (cláusula 4.5.1): rescisão imotivada antes do fim do período de 12 meses paga 30% das mensalidades que faltam. fn_multa_fidelidade(contrato, data) calcula o valor
--     com a fidelidade do cadastro do contrato (início e meses) ou, sem ela, no período corrente de 12 meses a partir da vigência inicial, com o parâmetro multa_fidelidade_pct;
--   • reajuste fora do índice (cláusula 3.4, “b”): exige aviso com no mínimo 30 dias de antecedência. vw_renovacao_reajuste_manual lista os ciclos com valor negociado diferente do índice,
--     ainda não aplicados, e se o aviso (comunicação do CX) já foi feito antes do prazo.
-- Pode ser rodado de novo sem erro.

insert into public.parametros (chave, valor, descricao, grupo, vigente_desde) values
  ('juros_dia_pct', 0.000333, 'Juros ao dia (1% ao mês pro rata die, contrato cláusula 3.5) × dias vencidos', 'encargos', date '2026-11-01'),
  ('multa_fidelidade_pct', 0.30, 'Multa por rescisão imotivada antes do fim do período de 12 meses: percentual das mensalidades que faltam (contrato cláusula 4.5.1)', 'contratos', date '2000-01-01'),
  ('reajuste_manual_aviso_dias', 30, 'Reajuste fora do índice: dias de antecedência mínima para avisar o cliente (contrato cláusula 3.4, b)', 'renovacao', date '2000-01-01')
on conflict do nothing;

insert into public.regua_marcos (id, dias, nome) values
  ('suspensao_acesso', 30, 'Pode suspender o acesso à plataforma (contrato, cláusula 3.6)'),
  ('rescisao',         60, 'Pode rescindir o contrato (contrato, cláusula 4.4)')
on conflict (id) do update set dias = excluded.dias, nome = excluded.nome;

create or replace function public.fn_multa_fidelidade(p_contrato text, p_data date default null) returns jsonb
language plpgsql stable as $$
declare
  k record; v_data date := coalesce(p_data, public.hoje()); v_ini date; v_fim date; v_n int; v_meses int; v_pct numeric := public.param('multa_fidelidade_pct');
begin
  select c.vigencia_inicial, c.valor_mensal, c.fidelidade_meses, c.fidelidade_inicio into k from public.contratos c where c.numero = p_contrato;
  if not found then return null; end if;
  if coalesce(k.fidelidade_meses, 0) > 0 and k.fidelidade_inicio is not null then
    -- fidelidade cadastrada no contrato: um período só (início + meses)
    v_ini := k.fidelidade_inicio; v_fim := (k.fidelidade_inicio + make_interval(months => k.fidelidade_meses))::date;
  elsif k.vigencia_inicial is not null then
    -- períodos de 12 meses a partir da assinatura (vigência inicial); renovação automática por iguais períodos
    v_n := greatest(0, floor(((extract(year from v_data) - extract(year from k.vigencia_inicial)) * 12 + extract(month from v_data) - extract(month from k.vigencia_inicial)
                              - case when extract(day from v_data) < extract(day from k.vigencia_inicial) then 1 else 0 end) / 12.0)::int);
    v_ini := (k.vigencia_inicial + make_interval(months => 12 * v_n))::date;
    v_fim := (k.vigencia_inicial + make_interval(months => 12 * (v_n + 1)))::date;
  else
    return null;
  end if;
  -- mensalidades que faltam: meses inteiros e fração (arredonda para cima) entre a data e o fim do período
  v_meses := case when v_data >= v_fim then 0 else greatest(0, (extract(year from age(v_fim, v_data)) * 12 + extract(month from age(v_fim, v_data)))::int + case when extract(day from age(v_fim, v_data)) > 0 then 1 else 0 end) end;
  return jsonb_build_object('periodo_inicio', v_ini, 'periodo_fim', v_fim, 'mensalidades_faltantes', v_meses, 'valor_mensal', k.valor_mensal, 'percentual', v_pct,
                            'multa', round(k.valor_mensal * v_meses * v_pct, 2));
end $$;

create or replace view public.vw_renovacao_reajuste_manual with (security_invoker = true) as
select c.numero_contrato, coalesce(cl.nome_fantasia, cl.razao_social) as cliente, c.competencia, c.vigencia_final_original as vigencia, c.valor_antigo, c.valor_novo_manual,
       round(c.valor_novo_manual - c.valor_antigo, 2) as reajuste,
       (c.vigencia_final_original - public.hoje()) as dias_para_vigencia,
       (c.vigencia_final_original - public.param('reajuste_manual_aviso_dias')::int) as avisar_ate,
       c.cx_comunicacao as aviso_feito,
       case when c.cx_comunicacao then 'avisado'
            when public.hoje() > c.vigencia_final_original - public.param('reajuste_manual_aviso_dias')::int then 'prazo_vencido'
            else 'avisar' end as situacao
  from public.renovacao_ciclos c
  join public.contratos k on k.numero = c.numero_contrato
  left join public.clientes cl on cl.cnpj = k.cnpj
 where c.valor_novo_manual is not null and c.valor_novo_aplicado is null and c.vigencia_final_original >= public.hoje() - 30;

grant select on public.vw_renovacao_reajuste_manual to authenticated;
grant execute on function public.fn_multa_fidelidade(text, date) to authenticated;

notify pgrst, 'reload schema';
select public.registrar_versao(131, 'juros_marcos_fidelidade_e_aviso_de_reajuste');

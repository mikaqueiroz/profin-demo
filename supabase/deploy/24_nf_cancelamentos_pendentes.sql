-- ProFin — atualização 0024 (cancelamentos de NF: pendentes do Contas a Receber e justificativa genérica para os anteriores a 2026). Para bancos que JÁ rodaram 0023. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0024 — Cancelamentos de NF: pendências vindas do Contas a Receber e justificativa genérica para os anteriores a 2026.
--
--   • Pendente = nota fiscal cancelada no Contas a Receber (situação "cancelada"), emitida a partir de 2026 (parâmetro nf_cancel_pendente_desde),
--     que ainda NÃO tem registro em nf_cancelamentos. A tela lista as pendentes para o Financeiro registrar a justificativa.
--   • Anteriores a 2026 sem registro: entram como registro de origem "omie" com justificativa genérica (não foi registrado exatamente; verificar no Omie).
--     As linhas da planilha que vieram sem justificativa também passam a ter essa justificativa genérica.
--   • A contagem "NFs canceladas por mês" do fechamento não conta os registros de origem "omie" (genéricos), para manter a contagem da planilha.

insert into public.parametros (chave, valor, descricao, grupo, vigente_desde) values
  ('nf_cancel_pendente_desde', 20260101, 'Cancelamentos de NF: notas canceladas no Contas a Receber emitidas a partir desta data (AAAAMMDD) ficam pendentes de justificativa', 'fechamento', date '2000-01-01')
on conflict do nothing;

create or replace function public.fn_nf_cancel_texto_generico() returns text
language sql immutable as $$
  select 'Cancelamento não foi registrado com justificativa na época; o motivo exato não foi localizado. Verificar no Omie.'
$$;

-- Notas canceladas no Contas a Receber a partir da data de corte e ainda sem registro.
create or replace view public.vw_nf_cancelamentos_pendentes with (security_invoker = true) as
select t.nota_fiscal as numero_nf,
       min(t.emissao) as data_emissao,
       max(t.numero_contrato) as numero_contrato,
       max(t.cnpj) as cnpj,
       max(coalesce(c.nome_fantasia, c.razao_social)) as cliente,
       sum(t.valor_conta) as valor_total,
       count(*)::int as titulos
  from public.titulos t
  left join public.clientes c on c.cnpj = t.cnpj
 where lower(t.situacao) like '%cancelad%'
   and t.nota_fiscal ~ '^[0-9]+$'
   and t.emissao >= to_date(public.param('nf_cancel_pendente_desde')::int::text, 'YYYYMMDD')
   and not exists (select 1 from public.nf_cancelamentos n where n.numero_nf = t.nota_fiscal)
 group by t.nota_fiscal;

-- Anteriores ao corte: registra o que falta com justificativa genérica e troca o texto das linhas da planilha sem justificativa.
create or replace function public.sincronizar_nf_cancelamentos_omie() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_novos int; v_atual int;
begin
  if auth.uid() is not null and not public.has_role('admin', 'analista') then
    raise exception 'Sem permissão para atualizar os cancelamentos.' using errcode = '42501';
  end if;
  insert into public.nf_cancelamentos (data_emissao, numero_nf, numero_contrato, cnpj, cliente, valor_total, justificativa, origem)
  select min(t.emissao), t.nota_fiscal, max(t.numero_contrato), max(t.cnpj), max(coalesce(c.nome_fantasia, c.razao_social)),
         sum(t.valor_conta), public.fn_nf_cancel_texto_generico(), 'omie'
    from public.titulos t
    left join public.clientes c on c.cnpj = t.cnpj
   where lower(t.situacao) like '%cancelad%'
     and t.nota_fiscal ~ '^[0-9]+$'
     and t.emissao is not null
     and t.emissao < to_date(public.param('nf_cancel_pendente_desde')::int::text, 'YYYYMMDD')
     and not exists (select 1 from public.nf_cancelamentos n where n.numero_nf = t.nota_fiscal)
   group by t.nota_fiscal
  on conflict (numero_nf, data_emissao) do nothing;
  get diagnostics v_novos = row_count;
  update public.nf_cancelamentos set justificativa = public.fn_nf_cancel_texto_generico()
   where justificativa = 'Cancelamento registrado na planilha (sem justificativa)';
  get diagnostics v_atual = row_count;
  return jsonb_build_object('registradas', v_novos, 'justificativas_atualizadas', v_atual);
end $$;

-- Uma vez, agora: completa os anteriores a 2026.
select public.sincronizar_nf_cancelamentos_omie();

-- Contagem do fechamento: só registros manuais e da planilha (os genéricos de origem "omie" não entram).
create or replace function public.fn_fechamento_indicadores(p_competencia date default public.hoje()) returns jsonb
language plpgsql stable as $$
declare
  v_ini   date := date_trunc('month', p_competencia)::date;
  v_fim   date := (date_trunc('month', p_competencia) + interval '1 month')::date - 1;
  v_corrente boolean := v_ini = date_trunc('month', public.hoje())::date;
  v_ref   date := least(v_fim, public.hoje());
  r record; s record; a record;
  v_rec numeric; v_perda_omie numeric; v_atraso numeric; v_juros numeric;
  v_f jsonb; v_perdas numeric; v_desc numeric; v_prev numeric; v_recup numeric;
  v_ctr jsonb; v_reg numeric; v_reg_ren numeric; v_reg_prev numeric; v_nfc int;
begin
  -- recebimentos do mês (pela data do último recebimento)
  select coalesce(sum(coalesce(t.valor_recebido, t.valor_conta)) filter (where public.fn_categoria_operacional(t.categoria)), 0),
         coalesce(sum(coalesce(t.valor_recebido, t.valor_conta)) filter (where t.conta_corrente ilike '%perda%'), 0),
         coalesce(sum(t.juros_multa), 0)
    into v_rec, v_perda_omie, v_juros
    from public.titulos t
   where lower(trim(t.situacao)) = 'recebido' and t.ultimo_recebimento between v_ini and v_fim;
  v_rec := v_rec - v_perda_omie;

  select coalesce(sum(coalesce(t.valor_recebido, t.valor_conta)) filter (where t.ultimo_recebimento - t.vencimento between 1 and 5), 0)  as f1,
         coalesce(sum(coalesce(t.valor_recebido, t.valor_conta)) filter (where t.ultimo_recebimento - t.vencimento between 6 and 10), 0) as f2,
         coalesce(sum(coalesce(t.valor_recebido, t.valor_conta)) filter (where t.ultimo_recebimento - t.vencimento between 11 and 15), 0) as f3,
         coalesce(sum(coalesce(t.valor_recebido, t.valor_conta)) filter (where t.ultimo_recebimento - t.vencimento between 16 and 30), 0) as f4,
         coalesce(sum(coalesce(t.valor_recebido, t.valor_conta)) filter (where t.ultimo_recebimento - t.vencimento between 31 and 60), 0) as f5,
         coalesce(sum(coalesce(t.valor_recebido, t.valor_conta)) filter (where t.ultimo_recebimento - t.vencimento between 61 and 90), 0) as f6,
         coalesce(sum(coalesce(t.valor_recebido, t.valor_conta)) filter (where t.ultimo_recebimento - t.vencimento >= 91), 0) as f7
    into r
    from public.titulos t
   where lower(trim(t.situacao)) = 'recebido' and t.ultimo_recebimento between v_ini and v_fim
     and public.fn_categoria_operacional(t.categoria) and coalesce(t.conta_corrente, '') not ilike '%perda%';
  v_atraso := r.f1 + r.f2 + r.f3 + r.f4 + r.f5 + r.f6 + r.f7;

  select * into s from public.fn_saldo_vencido(v_ref);
  select * into a from public.fn_saldo_vencido((v_ini - 1));      -- fim do mês anterior (para a recuperação)

  select coalesce(sum(valor), 0) into v_perdas from public.vw_perdas_mes where mes = v_ini;
  select coalesce(sum(c.desconto_concedido), 0) into v_desc from public.fn_concessoes_mensal(v_ini, v_ini) c where c.mes = v_ini;

  v_prev  := v_rec + s.saldo_mes;
  v_recup := a.saldo_acumulado + s.saldo_mes - s.saldo_acumulado - v_perdas;

  -- contratos: mês corrente = importação de Contratos e Serviços agora; mês fechado = foto gravada no fechamento
  if v_corrente then
    select jsonb_build_object('ativos',     count(*) filter (where situacao = 'Ativo'),
                              'suspensos',  count(*) filter (where situacao = 'Suspenso'),
                              'cancelados', count(*) filter (where situacao = 'Cancelado'))
      into v_ctr from public.contratos;
  else
    select jsonb_build_object('ativos', fc.ativos, 'suspensos', fc.suspensos, 'cancelados', fc.cancelados) into v_ctr
      from public.fechamento_contratos fc where fc.competencia = v_ini;
  end if;

  -- renegociação: vencem no mês e (nota REN0000 ou previsão de recebimento em outro mês)
  select coalesce(sum(t.valor_conta) filter (where t.nota_fiscal ~* '^REN[0-9]'), 0),
         coalesce(sum(t.valor_conta) filter (where (t.nota_fiscal is null or t.nota_fiscal !~* '^REN[0-9]')
                                        and t.previsao_recebimento is not null and date_trunc('month', t.previsao_recebimento) <> date_trunc('month', t.vencimento)), 0)
    into v_reg_ren, v_reg_prev
    from public.titulos t
   where t.vencimento between v_ini and v_fim and lower(t.situacao) not like '%cancelad%';
  v_reg := v_reg_ren + v_reg_prev;
  select count(*)::int into v_nfc from public.nf_cancelamentos n where n.data_emissao between v_ini and v_fim and n.origem <> 'omie';

  return jsonb_build_object(
    'competencia', v_ini, 'data_corte', v_ref,
    'previsao_recebimento', round(v_prev, 2),
    'recebidos_total', round(v_rec, 2),
    'pct_recebimento', case when v_prev > 0 then round(v_rec / v_prev, 6) end,
    'recebimento_atraso', round(v_atraso, 2),
    'pct_recebimento_atraso', case when v_prev > 0 then round(v_atraso / v_prev, 6) end,
    'atraso_faixas', jsonb_build_array(
        jsonb_build_object('faixa', 'De 1 a 5 dias',   'valor', round(r.f1, 2)),
        jsonb_build_object('faixa', 'De 6 a 10 dias',  'valor', round(r.f2, 2)),
        jsonb_build_object('faixa', 'De 11 a 15 dias', 'valor', round(r.f3, 2)),
        jsonb_build_object('faixa', 'De 16 a 30 dias', 'valor', round(r.f4, 2)),
        jsonb_build_object('faixa', 'De 31 a 60 dias', 'valor', round(r.f5, 2)),
        jsonb_build_object('faixa', 'De 61 a 90 dias', 'valor', round(r.f6, 2)),
        jsonb_build_object('faixa', 'Acima de 91 dias', 'valor', round(r.f7, 2))),
    'perdas', round(v_perdas, 2),
    'juros_multa_recebidos', round(v_juros, 2),
    'saldo_inadimplencia_acumulado', round(s.saldo_acumulado, 2),
    'saldo_inadimplencia_mes', round(s.saldo_mes, 2),
    'saldo_30_180', round(s.saldo_30_180, 2),
    'qtd_titulos_vencidos', s.qtd,
    'ticket_medio', case when s.qtd > 0 then round(s.saldo_acumulado / s.qtd, 2) end,
    'pct_inadimplencia_mes', case when v_prev > 0 then round(s.saldo_mes / v_prev, 6) end,
    'taxa_inadimplencia', case when v_prev > 0 then round(s.saldo_30_180 / v_prev, 6) end,
    'taxa_inadimplencia_sem_rj', case when v_prev > 0 then round((s.saldo_30_180 - s.saldo_rj_30_180) / v_prev, 6) end,
    'recuperacao_judicial_total', round(s.saldo_rj, 2),
    'recuperacao_inadimplencia', round(v_recup, 2),
    'desconto_concedido', round(v_desc, 2),
    'renegociacao', round(v_reg, 2),
    'renegociacao_ren', round(v_reg_ren, 2),
    'renegociacao_prorrogados', round(v_reg_prev, 2),
    'renegociacao_sem_previsao', not exists (select 1 from public.titulos t2 where t2.previsao_recebimento is not null),
    'nfs_canceladas', case when exists (select 1 from public.nf_cancelamentos n2 where n2.origem <> 'omie') then v_nfc end,
    'contratos', v_ctr
  );
end $$;

revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;

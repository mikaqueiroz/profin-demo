-- ProFin — atualização 0020 (fechamento mensal gerado pelo sistema). Para bancos que JÁ rodaram 0019. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo. Cria as funções de indicadores do fechamento e atualiza fechar_mes.

-- ProFin 0020 — Fechamento mensal gerado pelo próprio sistema (mesmos indicadores da planilha "Fechamento Mensal").
--
-- Regras (reproduzem as fórmulas da planilha de fechamento):
--   • Recebidos no mês  = valor recebido dos títulos "Recebido" cujo ÚLTIMO RECEBIMENTO cai no mês, sem categorias que não são
--                         receita de clientes (reembolso de despesas, mútuo, empréstimos) e sem as baixas por perda (conta "Inadimplência - Perdas").
--   • Recebimento em atraso = o mesmo, só de quem recebeu depois do vencimento, por faixa de dias de atraso (1-5, 6-10, 11-15, 16-30, 31-60, 61-90, 91+).
--   • Juros e multa recebidos = juros/multa dos títulos recebidos no mês.
--   • Saldo de inadimplência acumulado / do mês / de 30 a 180 dias / ticket médio = posição dos vencidos NO FIM do mês
--     (mês corrente: hoje). Meses passados são reconstruídos pelos títulos importados: o que foi recebido depois do fim do mês
--     ainda contava como vencido. É uma reconstrução; o número exato fica registrado no fechamento do mês.
--   • Previsão de recebimento = recebidos + saldo de inadimplência do mês.   % recebimento = recebidos ÷ previsão.
--   • Taxa de inadimplência = vencidos de 30 a 180 dias ÷ previsão (e a mesma sem recuperação judicial).
--   • Recuperação de inadimplência = saldo acumulado do mês anterior + inadimplência do mês − saldo acumulado − perdas.
--   • Perdas = Perdas e PDD (planilha, cartório, Omie, manual). Desconto concedido = módulo Descontos e isenções.
--   • Ainda sem fonte no sistema (aparecem como null/“pendente”): renegociação e NFs canceladas por mês; contratos ativos/suspensos/cancelados
--     só existem para o mês corrente (a foto de cada mês fica no fechamento).
--
-- Tudo em funções SQL: a tela só mostra. O fechamento do mês (fechar_mes) grava este conjunto junto dos indicadores do dashboard.

-- Categorias que NÃO são receita de clientes (mútuo entre empresas, empréstimos, reembolsos). Ajuste aqui se surgir outra.
create or replace function public.fn_categoria_operacional(p_categoria text) returns boolean
language sql immutable as $$
  select not (coalesce(p_categoria, '') ~* '(reembolso de despesas|m[úu]tuo|empr[ée]stimos? banc[áa]rios?)')
$$;

-- Posição dos títulos vencidos ao fim do dia p_data (mês corrente: hoje). Vencido = vencimento anterior ao corte e ainda não recebido no corte.
create or replace function public.fn_saldo_vencido(p_data date default public.hoje())
returns table (saldo_acumulado numeric, saldo_mes numeric, saldo_30_180 numeric, qtd int, saldo_rj numeric, saldo_rj_30_180 numeric)
language sql stable as $$
  with p as (
    select least(p_data + 1, public.hoje())                     as corte,      -- vencido = vencimento anterior ao corte
           least(p_data, public.hoje())                         as fim,        -- recebido depois de 'fim' ainda contava como vencido
           date_trunc('month', p_data)::date                    as ini_mes
  ), t as (
    select x.vencimento,
           (select corte from p) - x.vencimento                  as dias,
           (coalesce(x.conta_corrente, '') ilike 'recupera%judicial%') as rj,
           case when lower(trim(x.situacao)) = 'recebido' then x.valor_conta else x.valor_a_receber end as saldo
      from public.titulos x, p
     where lower(x.situacao) not like '%cancelad%'
       and public.fn_categoria_operacional(x.categoria)
       and x.vencimento < p.corte
       and ( case when lower(trim(x.situacao)) = 'recebido'
                  then x.ultimo_recebimento is not null and x.ultimo_recebimento > p.fim          -- recebido só depois do fim do dia: ainda era vencido
                  else (lower(trim(x.situacao)) like 'atrasad%' or lower(trim(x.situacao)) like 'recebido parcialmente%')
                       and x.valor_a_receber > 0 end )
  )
  select coalesce(sum(saldo), 0),
         coalesce(sum(saldo) filter (where vencimento >= (select ini_mes from p)), 0),
         coalesce(sum(saldo) filter (where dias between 30 and 180), 0),
         count(*)::int,
         coalesce(sum(saldo) filter (where rj), 0),
         coalesce(sum(saldo) filter (where rj and dias between 30 and 180), 0)
    from t
$$;

-- Indicadores do fechamento de uma competência, calculados agora a partir dos dados do sistema.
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
  v_ctr jsonb;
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

  if v_corrente then
    select jsonb_build_object('ativos',     count(*) filter (where situacao = 'Ativo'),
                              'suspensos',  count(*) filter (where situacao = 'Suspenso'),
                              'cancelados', count(*) filter (where situacao = 'Cancelado'))
      into v_ctr from public.contratos;
  end if;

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
    'renegociacao', null,
    'nfs_canceladas', null,
    'contratos', v_ctr
  );
end $$;

-- O que vale para a competência: o fechamento gravado (se o mês já foi fechado com este conjunto) ou o cálculo de agora.
create or replace function public.fn_fechamento_mes(p_competencia date default public.hoje()) returns jsonb
language plpgsql stable as $$
declare
  v_ini date := date_trunc('month', p_competencia)::date;
  v_g jsonb;
begin
  select si.indicadores -> 'fechamento' into v_g from public.snapshot_indicadores si where si.competencia = v_ini;
  if v_g is not null then return v_g || jsonb_build_object('fonte', 'fechado'); end if;
  return public.fn_fechamento_indicadores(v_ini) || jsonb_build_object(
    'fonte', case when exists (select 1 from public.snapshot_indicadores si where si.competencia = v_ini) then 'fechado_sem_detalhe'
                  when v_ini = date_trunc('month', public.hoje())::date then 'parcial'
                  else 'reconstruido' end);
end $$;

-- Série dos últimos p_meses (do mais antigo ao mais recente) terminando em p_ate.
create or replace function public.fn_fechamento_serie(p_ate date default public.hoje(), p_meses int default 12) returns jsonb
language sql stable as $$
  select coalesce(jsonb_agg(public.fn_fechamento_mes(m.d::date) order by m.d), '[]'::jsonb)
    from generate_series(date_trunc('month', p_ate) - (greatest(least(p_meses, 36), 1) - 1) * interval '1 month',
                         date_trunc('month', p_ate), interval '1 month') as m(d)
$$;

-- fechar_mes: passa a gravar também o conjunto de indicadores do fechamento (dentro de indicadores->'fechamento').
create or replace function public.fechar_mes(p_competencia date default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_comp date := date_trunc('month', public.hoje())::date;
  v_ind  jsonb;
begin
  if auth.uid() is not null and not public.has_role('admin', 'analista') then
    raise exception 'Sem permissão para fechar o mês.' using errcode = '42501';
  end if;
  if p_competencia is not null and date_trunc('month', p_competencia)::date <> v_comp then
    raise exception 'O fechamento só pode ser feito para o mês corrente (%).', to_char(v_comp, 'MM/YYYY');
  end if;
  if exists (select 1 from public.snapshot_indicadores where competencia = v_comp) then
    raise exception 'A competência % já está fechada.', to_char(v_comp, 'MM/YYYY');
  end if;

  perform public.recalcular_score();
  perform public.validar_assiduidade(v_comp);

  select to_jsonb(k) into v_ind from public.vw_kpis_dashboard k;
  v_ind := v_ind || jsonb_build_object('fechamento', public.fn_fechamento_indicadores(v_comp));
  insert into public.snapshot_indicadores (competencia, indicadores, fechado_por)
  values (v_comp, v_ind, auth.uid());

  insert into public.snapshot_score (data, cnpj, score, faixa, em_aberto, vencido)
  select public.hoje(), s.cnpj, s.score, s.faixa,
         coalesce(sum(t.valor_a_receber) filter (where t.em_aberto), 0),
         coalesce(sum(t.valor_a_receber) filter (where t.vencido), 0)
    from public.score_atual s
    left join public.vw_titulos t on t.cnpj = s.cnpj
   group by s.cnpj, s.score, s.faixa;

  return v_ind;
end $$;

revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;

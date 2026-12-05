-- ProFin — atualização 0022 (base de inadimplência, segmentação, reversão, cancelamentos de NF, renegociação e contratos por mês). Para bancos que JÁ rodaram 0021. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo. Depois reimporte o Contas a Receber para preencher a previsão de recebimento.

-- ProFin 0022 — Dados do fechamento que vinham da planilha, agora no sistema:
--   • Base de inadimplência do mês (lista por contrato, com motivo) e Segmentação da inadimplência (trimestre do contrato × carteira)
--   • Reversão dos inadimplentes (média de atraso dos recebimentos e motivos do atraso por mês)
--   • Cancelamentos de nota fiscal (registro manual com justificativa)
--   • Renegociação por mês e contratos ativos/suspensos/cancelados por mês
--
-- Regras:
--   • A base do mês é gravada no fechamento (fechar_mes). O mês corrente aparece calculado agora. Meses antigos podem ser carregados da planilha (origem "planilha").
--   • Segmentação = soma do valor vencido da base do mês por trimestre do contrato (Q2/2022…) e carteira (Bronze, Silver, Gold, Diamond).
--   • Motivos do atraso: percentual = títulos vencidos do motivo ÷ total de títulos vencidos da base do mês. Média de atraso = média simples dos dias de atraso dos
--     títulos recebidos em atraso no mês.
--   • Renegociação do mês = valor dos títulos que vencem no mês e (a) têm nota fiscal REN0000 ou (b) têm previsão de recebimento em outro mês.
--     A previsão de recebimento passa a vir da coluna "Previsão de Recebimento" do Contas a Receber (reimporte para preencher).
--   • Contratos por mês: contagem da importação "Contratos e Serviços" no fechamento do mês (mês corrente: ao vivo).

alter table public.titulos add column if not exists previsao_recebimento date;

-- Motivos do atraso: lista padronizada (a mesma do relatório da diretoria). Motivos antigos equivalentes são convertidos.
create or replace function public.fn_motivo_padrao(p_motivo text) returns text
language sql immutable as $$
  select case lower(trim(coalesce(p_motivo, '')))
    when ''                                    then null
    when 'dificuldade financeira'              then 'Cliente com problemas financeiros'
    when 'empresa encerrada / falida'          then 'Empresa encerrada / sem responsáveis ativos'
    when 'não localizado'                      then 'Falta de Contato/Resposta do Cliente'
    when 'nao localizado'                      then 'Falta de Contato/Resposta do Cliente'
    when 'esquecimento / falha operacional'    then 'Processos do Cliente Atrasando Pagamento'
    when 'aguardando aprovação interna'        then 'Processos do Cliente Atrasando Pagamento'
    when 'problema no boleto / nf'             then 'Divergência no Faturamento'
    when 'falência'                            then 'Recuperação Judicial'
    else trim(p_motivo) end
$$;

-- ── Cancelamentos de nota fiscal (registro manual) ───────────────────────────
create table if not exists public.nf_cancelamentos (
  id            bigint generated always as identity primary key,
  data_emissao  date not null,
  numero_nf     text not null,
  numero_contrato text,
  cnpj          text,
  cliente       text,
  valor_total   numeric(14, 2) not null default 0,
  justificativa text not null check (length(trim(justificativa)) >= 5),
  origem        text not null default 'manual',
  criado_por    uuid default auth.uid() references public.profiles (id),
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  updated_by    uuid,
  unique (numero_nf, data_emissao)
);
create index if not exists ix_nf_canc_data on public.nf_cancelamentos (data_emissao);

-- ── Base de inadimplência por mês (uma linha por contrato com vencidos) ──────
create table if not exists public.fechamento_inadimplentes (
  id               bigint generated always as identity primary key,
  competencia      date not null check (competencia = date_trunc('month', competencia)::date),
  numero_contrato  text,
  situacao_contrato text,
  cnpj             text,
  cliente          text not null,
  data_contrato    date,
  quarter          text,
  carteira         text,
  meses_assinatura int,
  valor_vencido    numeric(14, 2) not null default 0,
  qtd_vencidos     int not null default 0,
  qtd_faturado_aberto int,
  qtd_faturado_total  int,
  media_atraso_dias numeric(8, 2),
  motivo           text,
  origem           text not null default 'sistema',
  created_at       timestamptz not null default now(),
  unique (competencia, numero_contrato, cliente)
);
create index if not exists ix_fech_inad_comp on public.fechamento_inadimplentes (competencia);

-- ── Contratos ativos/suspensos/cancelados no fechamento do mês ───────────────
create table if not exists public.fechamento_contratos (
  competencia date primary key check (competencia = date_trunc('month', competencia)::date),
  ativos      int not null,
  suspensos   int not null,
  cancelados  int not null,
  origem      text not null default 'sistema',
  created_at  timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['nf_cancelamentos', 'fechamento_inadimplentes', 'fechamento_contratos'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select public.is_member()))', t || '_select', t);
    execute format('drop policy if exists %I on public.%I', t || '_insert', t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select public.has_role(''admin'', ''analista'')))', t || '_insert', t);
    execute format('drop policy if exists %I on public.%I', t || '_update', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select public.has_role(''admin'', ''analista''))) with check ((select public.has_role(''admin'', ''analista'')))', t || '_update', t);
    execute format('drop policy if exists %I on public.%I', t || '_delete', t);
    execute format('create policy %I on public.%I for delete to authenticated using ((select public.has_role(''admin'', ''analista'')))', t || '_delete', t);
  end loop;
end $$;

drop trigger if exists trg_nf_cancelamentos_upd on public.nf_cancelamentos;
create trigger trg_nf_cancelamentos_upd before insert or update on public.nf_cancelamentos for each row execute function public.set_updated();
drop trigger if exists trg_audit_nf_cancelamentos on public.nf_cancelamentos;
create trigger trg_audit_nf_cancelamentos after insert or update or delete on public.nf_cancelamentos for each row execute function public.audit_trigger('id');

-- ── Base de inadimplência de HOJE, calculada dos títulos vencidos ────────────
create or replace function public.fn_base_inadimplencia_atual()
returns table (numero_contrato text, situacao_contrato text, cnpj text, cliente text, data_contrato date, quarter text, carteira text,
               meses_assinatura int, valor_vencido numeric, qtd_vencidos int, qtd_faturado_aberto int, qtd_faturado_total int,
               media_atraso_dias numeric, motivo text)
language sql stable as $$
  with v as (
    select t.cnpj, t.numero_contrato, sum(t.valor_a_receber) as valor, count(*)::int as qtd, avg(t.dias_vencidos)::numeric as atraso
      from public.vw_titulos t where t.vencido group by t.cnpj, t.numero_contrato
  ), fat as (
    select t.cnpj, t.numero_contrato,
           count(*) filter (where t.em_aberto)::int as aberto, count(*) filter (where not t.cancelado)::int as total
      from public.vw_titulos t group by t.cnpj, t.numero_contrato
  )
  select v.numero_contrato, k.situacao, v.cnpj, r.nome, k.vigencia_inicial,
         case when k.vigencia_inicial is not null then 'Q' || extract(quarter from k.vigencia_inicial)::int || '/' || extract(year from k.vigencia_inicial)::int end,
         r.carteira,
         case when k.vigencia_inicial is not null then (extract(year from age(public.hoje(), k.vigencia_inicial)) * 12 + extract(month from age(public.hoje(), k.vigencia_inicial)))::int end,
         round(v.valor, 2), v.qtd, f.aberto, f.total, round(v.atraso, 2),
         public.fn_motivo_padrao(p.motivo)
    from v
    join public.vw_clientes_resumo r on r.cnpj = v.cnpj
    left join public.contratos k on k.numero = v.numero_contrato
    left join fat f on f.cnpj = v.cnpj and f.numero_contrato is not distinct from v.numero_contrato
    left join public.vw_pipeline_clientes p on p.cnpj = v.cnpj
   order by v.valor desc
$$;

-- Base do mês: a gravada no fechamento (ou carregada da planilha); no mês corrente sem fechamento, a de agora.
create or replace function public.fn_base_inadimplencia(p_competencia date default public.hoje())
returns table (numero_contrato text, situacao_contrato text, cnpj text, cliente text, data_contrato date, quarter text, carteira text,
               meses_assinatura int, valor_vencido numeric, qtd_vencidos int, qtd_faturado_aberto int, qtd_faturado_total int,
               media_atraso_dias numeric, motivo text, fonte text)
language plpgsql stable as $$
declare v_ini date := date_trunc('month', p_competencia)::date;
begin
  if exists (select 1 from public.fechamento_inadimplentes f where f.competencia = v_ini) then
    return query select f.numero_contrato, f.situacao_contrato, f.cnpj, f.cliente, f.data_contrato, f.quarter, f.carteira, f.meses_assinatura,
                        f.valor_vencido, f.qtd_vencidos, f.qtd_faturado_aberto, f.qtd_faturado_total, f.media_atraso_dias, public.fn_motivo_padrao(f.motivo),
                        case when f.origem = 'planilha' then 'planilha' else 'fechado' end
                   from public.fechamento_inadimplentes f where f.competencia = v_ini order by f.valor_vencido desc;
  elsif v_ini = date_trunc('month', public.hoje())::date then
    return query select a.*, 'parcial'::text from public.fn_base_inadimplencia_atual() a;
  end if;
end $$;

-- Segmentação da inadimplência: valor vencido por trimestre do contrato × carteira, a partir da base do mês.
create or replace function public.fn_segmentacao_inadimplencia(p_competencia date default public.hoje()) returns jsonb
language sql stable as $$
  with b as (select b.quarter, lower(b.carteira) as cart, b.valor_vencido from public.fn_base_inadimplencia(p_competencia) b where b.quarter is not null),
  qs as (
    select q from (
      select distinct 'Q' || extract(quarter from k.vigencia_inicial)::int || '/' || extract(year from k.vigencia_inicial)::int as q,
             extract(year from k.vigencia_inicial) * 10 + extract(quarter from k.vigencia_inicial) as ord
        from public.contratos k where k.vigencia_inicial is not null
      union
      select distinct b.quarter, substr(b.quarter, 4)::int * 10 + substr(b.quarter, 2, 1)::int from b
    ) x order by ord
  ), linhas as (
    select qs.q as quarter,
           coalesce(sum(b.valor_vencido) filter (where b.cart = 'bronze'), 0)  as bronze,
           coalesce(sum(b.valor_vencido) filter (where b.cart = 'silver'), 0)  as silver,
           coalesce(sum(b.valor_vencido) filter (where b.cart = 'gold'), 0)    as gold,
           coalesce(sum(b.valor_vencido) filter (where b.cart = 'diamond'), 0) as diamond,
           coalesce(sum(b.valor_vencido), 0) as total
      from qs left join b on b.quarter = qs.q group by qs.q
  )
  select jsonb_build_object(
    'competencia', date_trunc('month', p_competencia)::date,
    'quarters', coalesce((select jsonb_agg(to_jsonb(l) order by substr(l.quarter, 4)::int, substr(l.quarter, 2, 1)::int) from linhas l), '[]'::jsonb),
    'total', (select jsonb_build_object('bronze', coalesce(sum(bronze), 0), 'silver', coalesce(sum(silver), 0), 'gold', coalesce(sum(gold), 0),
                                          'diamond', coalesce(sum(diamond), 0), 'total', coalesce(sum(total), 0)) from linhas))
$$;

-- Reversão dos inadimplentes: por mês, recebimento em atraso, média de atraso (dias) e motivos do atraso (% dos títulos vencidos da base do mês).
create or replace function public.fn_reversao_serie(p_ate date default public.hoje(), p_meses int default 12) returns jsonb
language plpgsql stable as $$
declare
  v_ate date := date_trunc('month', p_ate)::date;
  v_n   int  := greatest(least(p_meses, 36), 1);
  m date; ini date; fim date; out jsonb := '[]'::jsonb; r record; mot jsonb;
begin
  for i in reverse (v_n - 1)..0 loop
    m := (v_ate - (i || ' months')::interval)::date;
    ini := m; fim := (m + interval '1 month')::date - 1;
    select coalesce(sum(coalesce(t.valor_recebido, t.valor_conta)), 0) as atraso, avg(t.ultimo_recebimento - t.vencimento)::numeric as media, count(*)::int as qtd
      into r
      from public.titulos t
     where lower(trim(t.situacao)) = 'recebido' and t.ultimo_recebimento between ini and fim and t.ultimo_recebimento > t.vencimento
       and public.fn_categoria_operacional(t.categoria) and coalesce(t.conta_corrente, '') not ilike '%perda%';
    select coalesce(jsonb_agg(jsonb_build_object('motivo', x.motivo, 'qtd', x.qtd, 'pct', round(x.qtd::numeric / nullif(x.total, 0), 4)) order by x.qtd desc), '[]'::jsonb)
      into mot
      from (select coalesce(b.motivo, 'Sem motivo informado') as motivo, sum(b.qtd_vencidos)::int as qtd, sum(sum(b.qtd_vencidos)) over ()::int as total
              from public.fn_base_inadimplencia(m) b group by 1) x;
    out := out || jsonb_build_array(jsonb_build_object('competencia', m, 'recebimento_atraso', round(r.atraso, 2), 'media_atraso_dias', round(r.media, 2),
                                                       'qtd_recebimentos_atraso', r.qtd, 'motivos', mot));
  end loop;
  return out;
end $$;

-- Indicadores do fechamento: renegociação, NFs canceladas e contratos por mês passam a ter fonte.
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
  select count(*)::int into v_nfc from public.nf_cancelamentos n where n.data_emissao between v_ini and v_fim;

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
    'nfs_canceladas', case when exists (select 1 from public.nf_cancelamentos) then v_nfc end,
    'contratos', v_ctr
  );
end $$;

-- fechar_mes: grava também os contratos do mês e a base de inadimplência.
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

  -- fotos do mês: contratos por situação e a base de inadimplência (com o motivo de cada contrato)
  insert into public.fechamento_contratos (competencia, ativos, suspensos, cancelados)
  select v_comp, count(*) filter (where situacao = 'Ativo'), count(*) filter (where situacao = 'Suspenso'), count(*) filter (where situacao = 'Cancelado')
    from public.contratos
  on conflict (competencia) do nothing;
  insert into public.fechamento_inadimplentes (competencia, numero_contrato, situacao_contrato, cnpj, cliente, data_contrato, quarter, carteira, meses_assinatura,
                                               valor_vencido, qtd_vencidos, qtd_faturado_aberto, qtd_faturado_total, media_atraso_dias, motivo, origem)
  select v_comp, b.numero_contrato, b.situacao_contrato, b.cnpj, b.cliente, b.data_contrato, b.quarter, b.carteira, b.meses_assinatura,
         b.valor_vencido, b.qtd_vencidos, b.qtd_faturado_aberto, b.qtd_faturado_total, b.media_atraso_dias, b.motivo, 'sistema'
    from public.fn_base_inadimplencia_atual() b
  on conflict (competencia, numero_contrato, cliente) do nothing;

  insert into public.snapshot_score (data, cnpj, score, faixa, em_aberto, vencido)
  select public.hoje(), s.cnpj, s.score, s.faixa,
         coalesce(sum(t.valor_a_receber) filter (where t.em_aberto), 0),
         coalesce(sum(t.valor_a_receber) filter (where t.vencido), 0)
    from public.score_atual s
    left join public.vw_titulos t on t.cnpj = s.cnpj
   group by s.cnpj, s.score, s.faixa;

  return v_ind;
end $$;

revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;

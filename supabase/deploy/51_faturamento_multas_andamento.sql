-- ProFin — atualização 0051 (conferência de faturamento: serviços de multas pelo uso próprio, andamento por contrato e mudanças do cadastro). Para bancos que JÁ rodaram 0050. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0051 — Conferência de faturamento de novembro/26:
--   (1) Gestão de Multas: o consolidado do Opslog passou a trazer, por unidade, “MULTAS - PLACAS MONITORADAS” e “MULTAS - INDICAÇÕES DE CONDUTOR”.
--       O serviço Placa ativa e monitorada (SRV00028) cobra pelas placas monitoradas; Indicação de Condutor (SRV00029), FICI (SRV00030) e CNH Digital (SRV00031)
--       cobram pelas indicações do mês. Consolidado sem essas colunas (meses anteriores) usa o total de placas no SRV00028 e zero indicações.
--   (2) Andamento por contrato no ciclo: conferido, pré-nota enviada e faturado (quem e quando), no lugar das marcas OMIE / Pré-nota enviada / Faturado da aba do mês.
--   (3) Mudanças do cadastro desde o cálculo do mês anterior: itens novos e alterações (status, preço, modo…), vindas da importação ou do ProFin.
-- Pode ser rodado de novo sem erro.

alter table public.fat_uso add column if not exists multas_placas int;
alter table public.fat_uso add column if not exists multas_indicacoes int;

create or replace function public.importar_fat_uso(p_competencia date, p_linhas jsonb, p_arquivo text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_comp date := date_trunc('month', p_competencia)::date; v_n int;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para importar o uso do faturamento.' using errcode = '42501'; end if;
  if p_linhas is null or jsonb_typeof(p_linhas) <> 'array' or jsonb_array_length(p_linhas) = 0 then raise exception 'O consolidado está vazio.'; end if;
  delete from public.fat_uso where competencia = v_comp;
  insert into public.fat_uso (competencia, cod_empresa, cod_unidade, empresa, unidade, usada_para, placas, colaboradores, multas_placas, multas_indicacoes, arquivo)
  select v_comp, x.cod_empresa, x.cod_unidade, max(x.empresa), max(x.unidade), max(x.usada_para), sum(x.placas)::int, sum(x.colaboradores)::int, sum(x.multas_placas)::int, sum(x.multas_indicacoes)::int, p_arquivo
    from jsonb_to_recordset(p_linhas) as x(cod_empresa int, empresa text, cod_unidade int, unidade text, usada_para text, placas int, colaboradores int, multas_placas int, multas_indicacoes int)
   group by x.cod_empresa, x.cod_unidade;
  get diagnostics v_n = row_count;
  return jsonb_build_object('competencia', v_comp, 'unidades', v_n);
end $$;

-- ── Andamento por contrato no ciclo ─────────────────────────────────────────
create table if not exists public.fat_andamento (
  competencia       date not null check (competencia = date_trunc('month', competencia)::date),
  contrato          text not null,
  conferido         boolean not null default false,
  conferido_por     text,
  conferido_em      timestamptz,
  pre_nota_enviada  boolean not null default false,
  pre_nota_por      text,
  pre_nota_em       timestamptz,
  faturado          boolean not null default false,
  faturado_por      text,
  faturado_em       timestamptz,
  nota              text,
  primary key (competencia, contrato)
);
alter table public.fat_andamento enable row level security;
drop policy if exists fat_andamento_select on public.fat_andamento;
create policy fat_andamento_select on public.fat_andamento for select to authenticated using ((select public.is_member()));
drop trigger if exists trg_audit_fat_andamento on public.fat_andamento;
create trigger trg_audit_fat_andamento after insert or update or delete on public.fat_andamento for each row execute function public.audit_trigger('contrato');

-- Marca ou desmarca uma etapa do contrato no ciclo: conferido | pre_nota | faturado
create or replace function public.fat_andamento_definir(p_competencia date, p_contrato text, p_etapa text, p_valor boolean, p_nota text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_comp date := date_trunc('month', p_competencia)::date; v_nome text;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para registrar o andamento do faturamento.' using errcode = '42501'; end if;
  if p_etapa not in ('conferido', 'pre_nota', 'faturado') then raise exception 'Etapa inválida: use conferido, pre_nota ou faturado.'; end if;
  select coalesce(nome, email) into v_nome from public.profiles where id = auth.uid();
  insert into public.fat_andamento (competencia, contrato) values (v_comp, p_contrato) on conflict do nothing;
  update public.fat_andamento a set
    conferido        = case when p_etapa = 'conferido' then p_valor else a.conferido end,
    conferido_por    = case when p_etapa = 'conferido' then case when p_valor then v_nome end else a.conferido_por end,
    conferido_em     = case when p_etapa = 'conferido' then case when p_valor then now() end else a.conferido_em end,
    pre_nota_enviada = case when p_etapa = 'pre_nota' then p_valor else a.pre_nota_enviada end,
    pre_nota_por     = case when p_etapa = 'pre_nota' then case when p_valor then v_nome end else a.pre_nota_por end,
    pre_nota_em      = case when p_etapa = 'pre_nota' then case when p_valor then now() end else a.pre_nota_em end,
    faturado         = case when p_etapa = 'faturado' then p_valor else a.faturado end,
    faturado_por     = case when p_etapa = 'faturado' then case when p_valor then v_nome end else a.faturado_por end,
    faturado_em      = case when p_etapa = 'faturado' then case when p_valor then now() end else a.faturado_em end,
    nota             = case when p_nota is not null then nullif(trim(p_nota), '') else a.nota end
   where a.competencia = v_comp and a.contrato = p_contrato;
end $$;

-- ── Mudanças do cadastro desde o cálculo do mês anterior ────────────────────
create or replace function public.fat_mudancas_cadastro(p_competencia date) returns table (
  tipo text, em timestamptz, origem text, cod_empresa int, empresa text, cod_unidade int, unidade text, contrato text, codigo_produto text, produto text, status text, mudancas jsonb)
language sql stable as $$
  with p as (select coalesce((select max(l.calculado_em) from public.fat_linhas l where l.competencia = (date_trunc('month', p_competencia) - interval '1 month')::date),
                             (date_trunc('month', p_competencia) - interval '1 month')::timestamptz) as desde)
  select x.* from (
  select 'novo'::text as tipo, i.created_at as em, i.origem, i.cod_empresa, i.empresa, i.cod_unidade, i.unidade, i.contrato, i.codigo_produto, i.produto, i.status, null::jsonb as mudancas
    from public.fat_itens i, p where i.created_at > p.desde
  union all
  select 'alterado', h.em, h.origem, i.cod_empresa, i.empresa, i.cod_unidade, i.unidade, i.contrato, i.codigo_produto, i.produto, i.status, h.mudancas
    from public.fat_itens_historico h join public.fat_itens i on i.id = h.item_id, p where h.acao = 'alterado' and h.em > p.desde
  ) x order by x.em desc, x.empresa, x.unidade, x.codigo_produto, x.tipo, x.mudancas::text
$$;

-- ── Cálculo: serviços de multas pelo uso próprio ──
create or replace function public.fat_calcular(p_competencia date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_comp date := date_trunc('month', p_competencia)::date;
  v_fim  date := (date_trunc('month', p_competencia) + interval '1 month')::date - 1;
  v_ant  date := (date_trunc('month', p_competencia) - interval '1 month')::date;
  v_n int; v_uso int; v_uso_ant boolean; v_hist_ant boolean;
begin
  if auth.uid() is not null and not public.has_role('admin', 'analista') then raise exception 'Sem permissão para calcular o faturamento.' using errcode = '42501'; end if;
  select count(*) into v_uso from public.fat_uso where competencia = v_comp;
  select exists (select 1 from public.fat_uso where competencia = v_ant) into v_uso_ant;
  select exists (select 1 from public.fat_hist where competencia = v_ant and origem = 'planilha') into v_hist_ant;
  if v_uso = 0 then raise exception 'Importe o consolidado do mês % antes de calcular.', to_char(v_comp, 'MM/YYYY'); end if;
  delete from public.fat_linhas where competencia = v_comp;
  insert into public.fat_linhas (competencia, item_id, contrato, cod_empresa, cod_unidade, empresa, unidade, status, projeto_omie, modo, codigo_produto, produto, cobra, tipo_valor, tem_uso,
                                 placas, colaboradores, faixa, valor_calc, memoria, ref_item_id, placas_ant, faixa_ant, valor_ant, status_ant, hist_ant, valor_planilha)
  with base as (
    select i.*,
           case when i.codigo_produto = 'SRV00028' then coalesce(u.multas_placas, u.placas)
                when i.codigo_produto in ('SRV00029', 'SRV00030', 'SRV00031') then coalesce(u.multas_indicacoes, 0)
                else u.placas end as uso_placas, u.colaboradores as uso_colab, (u.cod_unidade is not null) as tem_uso,
           case when i.codigo_produto = 'SRV00028' then coalesce(ua.multas_placas, ua.placas)
                when i.codigo_produto in ('SRV00029', 'SRV00030', 'SRV00031') then coalesce(ua.multas_indicacoes, 0)
                else ua.placas end as ua_placas, h.status as h_status, h.valor_total as h_valor, (h.chave is not null) as tem_hist, v_uso_ant as uso_ant_existe,
           hp.status as hp_status, hp.valor_total as hp_valor,
           (i.status = 'ATIVO' and (i.inicio_cobranca is null or i.inicio_cobranca <= v_fim)) as cobra,
           case when i.modo = 'PLACA-FAIXA' and i.fx1_valor is null and coalesce(i.placa_fixo, 0) > 0 then 'PLACA-FIXO' else i.modo end as modo_calc
      from public.fat_itens i
      left join public.fat_uso u  on u.competencia = v_comp and u.cod_empresa = i.cod_empresa and u.cod_unidade = i.cod_unidade
      left join public.fat_uso ua on ua.competencia = v_ant and ua.cod_empresa = i.cod_empresa and ua.cod_unidade = i.cod_unidade
      left join public.fat_hist h  on h.competencia = v_ant  and h.origem = 'planilha' and h.chave = i.chave
      left join public.fat_hist hp on hp.competencia = v_comp and hp.origem = 'planilha' and hp.chave = i.chave
  ),
  gi as (
    select distinct on (contrato, codigo_produto, cod_unidade) contrato, codigo_produto, cod_unidade, uso_placas, ua_placas
      from base where soma_grupo and cobra and contrato is not null order by contrato, codigo_produto, cod_unidade, id
  ),
  gs as (
    select contrato, codigo_produto, sum(coalesce(uso_placas, 0)) as pg, sum(coalesce(ua_placas, 0)) as pga from gi group by contrato, codigo_produto
  ),
  gr as (
    select distinct on (contrato, codigo_produto) contrato, codigo_produto, id as ref_id
      from base where soma_grupo and cobra and contrato is not null
     order by contrato, codigo_produto, (fx1_valor is null and valor_fixo is null and placa_fixo is null), id
  ),
  calc as (
    select b.*, gr.ref_id,
           case when gr.ref_id is not null then gs.pg else b.uso_placas end as placas_calc,
           case when not b.uso_ant_existe then null when gr.ref_id is not null then gs.pga else coalesce(b.ua_placas, 0) end as placas_ant_calc,
           (gr.ref_id is not null and gr.ref_id <> b.id) as seguidor
      from base b
      left join gr on b.soma_grupo and b.cobra and gr.contrato = b.contrato and gr.codigo_produto is not distinct from b.codigo_produto
      left join gs on gs.contrato = gr.contrato and gs.codigo_produto is not distinct from gr.codigo_produto
  )
  select v_comp, c.id, c.contrato, c.cod_empresa, c.cod_unidade, c.empresa, c.unidade, c.status, c.projeto_omie, c.modo, c.codigo_produto, c.produto, c.cobra,
         case when not c.cobra then 'sem_cobranca'
              when lower(coalesce(c.projeto_omie, '')) like 'valida%' or lower(coalesce(c.projeto_omie, '')) like 'projeto 30%' or c.modo = 'COLABORADOR' then 'manual'
              else 'calculado' end,
         c.tem_uso, c.placas_calc, c.uso_colab,
         case when c.cobra and not c.seguidor then v.faixa end,
         case when not c.cobra or c.seguidor then 0
              when c.desconto_pct is not null and v_comp >= coalesce(date_trunc('month', c.desconto_inicio)::date, v_comp) and (c.desconto_fim is null or v_comp <= c.desconto_fim)
                then round(coalesce(v.valor, 0) * (1 - c.desconto_pct), 2)
              else coalesce(v.valor, 0) end,
         case when not c.cobra then 'Não cobra: status ' || coalesce(c.status, 'vazio')
              when c.seguidor then 'Somado ao item #' || c.ref_id || ' (soma de placas do contrato e serviço)'
              else v.memoria || case when c.codigo_produto = 'SRV00028' then ' (placas monitoradas)' when c.codigo_produto in ('SRV00029', 'SRV00030', 'SRV00031') then ' (indicações de condutor)' else '' end || case when c.modo_calc <> c.modo then ' (modo ' || c.modo || ' sem faixas: aplicado o valor por placa; corrigir o cadastro)' else '' end
                            || case when c.ref_id is not null then ' (soma de ' || c.placas_calc::int || ' placas do contrato e serviço)' else '' end
                            || case when c.desconto_pct is not null then ' · desconto ' || round(c.desconto_pct * 100, 1) || '%' else '' end end,
         c.ref_id,
         c.placas_ant_calc, case when c.cobra and not c.seguidor and c.h_status = 'ATIVO' and c.uso_ant_existe then va.faixa end,
         case when not c.tem_hist then null when c.h_status <> 'ATIVO' or c.seguidor then 0 when not c.uso_ant_existe then null else coalesce(va.valor, 0) end,
         c.h_status, v_hist_ant,
         case when c.hp_status = 'ATIVO' then coalesce(c.hp_valor, 0) end
    from calc c
    cross join lateral public.fat_valor(c.modo_calc, c.valor_fixo, c.placa_fixo, c.fx1_qtd, c.fx1_valor, c.fx2_qtd, c.fx2_valor, c.fx3_qtd, c.fx3_valor, c.fx4_qtd, c.fx4_valor, c.fx5_qtd, c.fx5_valor,
                                          c.kit_valor, c.kit_qtd, c.placas_calc) v
    cross join lateral public.fat_valor(c.modo_calc, c.valor_fixo, c.placa_fixo, c.fx1_qtd, c.fx1_valor, c.fx2_qtd, c.fx2_valor, c.fx3_qtd, c.fx3_valor, c.fx4_qtd, c.fx4_valor, c.fx5_qtd, c.fx5_valor,
                                          c.kit_valor, c.kit_qtd, c.placas_ant_calc) va;
  get diagnostics v_n = row_count;
  return jsonb_build_object('competencia', v_comp, 'linhas', v_n, 'uso_anterior', v_uso_ant);
end $$;

-- ── Relatório por contrato: andamento ──
create or replace view public.vw_fat_contratos with (security_invoker = true) as
with prova as (
  select h.competencia, h.contrato, max(h.prova_real) as prova_real
    from public.fat_hist h where h.origem = 'planilha' and h.prova_real > 0 group by h.competencia, h.contrato
), agg as (
  select v.competencia, v.contrato,
         max(v.empresa) as empresa,
         min(case when v.projeto_omie ilike 'const%' then 1 when v.projeto_omie ilike 'valida%' or v.projeto_omie ilike 'projeto 30%' then 2 when v.projeto_omie ilike 'vari%' then 3 when v.projeto_omie ilike 'pre%' then 4 else 5 end) as etapa_ord,
         count(*) filter (where v.cobra) as linhas_cobrando,
         round(coalesce(sum(v.valor_final) filter (where v.cobra), 0), 2) as valor_novo,
         round(coalesce(sum(v.valor_ant), 0), 2) as valor_anterior,
         round(coalesce(sum(v.valor_planilha), 0), 2) as valor_planilha,
         count(*) filter (where v.alteracao is not null) as qtd_alteradas,
         count(*) filter (where v.alteracao = 'faixa') as qtd_faixa,
         count(*) filter (where v.alteracao = 'valor') as qtd_valor,
         count(*) filter (where v.alteracao = 'novo') as qtd_novos,
         count(*) filter (where v.alteracao = 'removido') as qtd_removidos,
         count(*) filter (where v.pendente_manual) as pendentes_manuais,
         round(coalesce(sum(v.valor_calc) filter (where v.pendente_manual), 0), 2) as referencia_manual
    from public.vw_fat_linhas v
   where v.contrato is not null and (v.cobra or v.alteracao is not null)
   group by v.competencia, v.contrato
)
select a.competencia, a.contrato,
       coalesce(cl.nome_fantasia, cl.razao_social, a.empresa) as cliente, k.cnpj,
       a.linhas_cobrando, a.valor_novo, a.valor_anterior, k.valor_mensal as valor_omie, k.situacao as situacao_omie,
       a.valor_planilha, p.prova_real, pa.prova_real as prova_anterior,
       coalesce(k.valor_mensal, pa.prova_real, nullif(a.valor_anterior, 0)) as valor_referencia,
       case when k.valor_mensal is not null then 'Omie' when pa.prova_real is not null then 'Prova real do mês anterior' when a.valor_anterior > 0 then 'Soma das linhas do mês anterior' end as fonte_referencia,
       a.qtd_alteradas, a.qtd_faixa, a.qtd_valor, a.qtd_novos, a.qtd_removidos, a.pendentes_manuais, a.referencia_manual,
       round(a.valor_novo - coalesce(k.valor_mensal, pa.prova_real, nullif(a.valor_anterior, 0), 0), 2) as diferenca_referencia,
       round(a.valor_novo - coalesce(p.prova_real, 0), 2) as diferenca_prova,
       case a.etapa_ord when 1 then 'Constantes' when 2 then 'Validação' when 3 then 'Variáveis' when 4 then 'Pré-notas' else 'Sem projeto' end as etapa,
       (an.contrato is not null) as anual,
       (an.contrato is not null and extract(month from a.competencia)::int = any(an.meses_faturamento)) as anual_fatura_no_mes,
       coalesce(ad.conferido, false) as conferido, coalesce(ad.pre_nota_enviada, false) as pre_nota_enviada, coalesce(ad.faturado, false) as faturado,
       ad.conferido_por, ad.conferido_em, ad.pre_nota_por, ad.pre_nota_em, ad.faturado_por, ad.faturado_em, ad.nota as andamento_nota
  from agg a
  left join public.fat_andamento ad on ad.competencia = a.competencia and ad.contrato = a.contrato
  left join public.anuais_contratos an on an.contrato = a.contrato and an.situacao = 'Ativo'
  left join public.contratos k on k.numero = a.contrato
  left join public.clientes cl on cl.cnpj = k.cnpj
  left join prova p  on p.competencia = a.competencia and p.contrato = a.contrato
  left join prova pa on pa.competencia = (a.competencia - interval '1 month')::date and pa.contrato = a.contrato;

create or replace function public.fat_resumo(p_competencia date) returns jsonb
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp, (date_trunc('month', p_competencia) - interval '1 month')::date as ant),
  u  as (select count(*) as unidades, coalesce(sum(placas), 0) as placas, max(arquivo) as arquivo, count(*) filter (where colab_cadastrados is not null) as com_colab from public.fat_uso, c where competencia = c.comp),
  ua as (select count(*) as unidades, max(arquivo) as arquivo from public.fat_uso, c where competencia = c.ant),
  i  as (select count(*) as itens, count(*) filter (where status = 'ATIVO') as ativos, count(*) filter (where editado_em is not null) as corrigidos, count(*) filter (where soma_grupo) as soma_grupo from public.fat_itens),
  l  as (select count(*) as linhas, max(calculado_em) as calculado_em from public.fat_linhas, c where competencia = c.comp),
  k  as (select count(*) as contratos,
                count(*) filter (where qtd_alteradas > 0) as com_alteracao_uso,
                count(*) filter (where abs(diferenca_referencia) > 0.5) as com_diferenca,
                count(*) filter (where qtd_alteradas > 0 or abs(diferenca_referencia) > 0.5 or pendentes_manuais > 0) as alterados,
                coalesce(sum(valor_novo), 0) as novo, coalesce(sum(valor_referencia), 0) as referencia, coalesce(sum(valor_planilha), 0) as planilha,
                coalesce(sum(pendentes_manuais), 0) as pendentes, count(*) filter (where prova_real > 0 and abs(valor_novo - prova_real) > 1) as divergem_prova
           from public.vw_fat_contratos, c where competencia = c.comp and not (anual and not anual_fatura_no_mes)),
  ex as (select count(*) filter (where severidade = 'alerta' and not revisada) as alertas, count(*) filter (where severidade = 'info' and not revisada) as infos, count(*) filter (where revisada) as revisadas from public.fat_excecoes((select comp from c))),
  an as (select count(*) as total, count(*) filter (where not faturado) as pendentes, coalesce(sum(total_calculado) filter (where not faturado), 0) as valor_pendente from public.fn_anuais_mes((select comp from c)) where situacao = 'Ativo'),
  ad as (select count(*)::int as total, (count(*) filter (where conferido))::int as conferidos, (count(*) filter (where pre_nota_enviada))::int as pre_notas, (count(*) filter (where faturado))::int as faturados
           from public.vw_fat_contratos, c where competencia = c.comp and linhas_cobrando > 0 and not (anual and not anual_fatura_no_mes)),
  h  as (select exists (select 1 from public.fat_hist, c where competencia = c.ant) as hist_anterior, exists (select 1 from public.fat_hist, c where competencia = c.comp) as hist_atual)
  select jsonb_build_object(
    'competencia', c.comp, 'anterior', c.ant,
    'uso', jsonb_build_object('unidades', u.unidades, 'placas', u.placas, 'arquivo', u.arquivo, 'com_colaboradores', u.com_colab),
    'uso_anterior', jsonb_build_object('unidades', ua.unidades, 'arquivo', ua.arquivo),
    'itens', jsonb_build_object('total', i.itens, 'ativos', i.ativos, 'corrigidos', i.corrigidos, 'soma_grupo', i.soma_grupo),
    'calculo', jsonb_build_object('linhas', l.linhas, 'calculado_em', l.calculado_em),
    'contratos', jsonb_build_object('total', k.contratos, 'alterados', k.alterados, 'com_alteracao_uso', k.com_alteracao_uso, 'com_diferenca', k.com_diferenca,
                                    'valor_novo', round(k.novo, 2), 'valor_referencia', round(k.referencia, 2), 'valor_planilha', round(k.planilha, 2), 'pendentes_manuais', k.pendentes, 'divergem_prova', k.divergem_prova),
    'excecoes', jsonb_build_object('alertas', ex.alertas, 'infos', ex.infos, 'revisadas', ex.revisadas),
    'planilha', jsonb_build_object('anterior', h.hist_anterior, 'atual', h.hist_atual),
    'andamento', jsonb_build_object('total', ad.total, 'conferidos', ad.conferidos, 'pre_notas', ad.pre_notas, 'faturados', ad.faturados),
    'anuais', jsonb_build_object('total', an.total, 'pendentes', an.pendentes, 'valor_pendente', round(an.valor_pendente, 2)))
    from c, u, ua, i, l, k, ex, h, an, ad;
$$;

revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;
revoke execute on function public.fat_itens_historico_trg() from authenticated;
revoke execute on function public.casos_titulos_trg() from authenticated;

notify pgrst, 'reload schema';

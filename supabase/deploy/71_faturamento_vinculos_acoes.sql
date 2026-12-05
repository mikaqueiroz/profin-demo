-- ProFin — atualização 0071 (faturamento: reajuste da renovação, lançado automático, justificar alertas de vínculo e Análise de faturamento ligada ao contrato). Para bancos que JÁ rodaram 0070. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0071 — Faturamento: ações sobre os vínculos (reajuste da renovação, lançado automático, justificar alertas) e ligação da Análise de faturamento ao contrato.
--  1) fat_aplicar_reajuste: aplica o reajuste de um ciclo de renovação CONCLUÍDO nos preços dos itens ativos/suspensos do contrato (valor_novo ÷ valor_antigo sobre valor fixo, valor por placa,
--     valor do kit e valores das faixas). Cada ciclo só pode ser aplicado uma vez (fat_reajustes_aplicados); “só marcar” registra que os preços já estavam atualizados, sem mexer neles.
--     Novo alerta reajuste_nao_aplicado: ciclo renovado neste mês ou no anterior, com reajuste, ainda não aplicado/marcado.
--  2) fat_marcar_lancados_automatico: marca como “lançado” (checklist 2) os contratos cujo emitido no Omie confere com o calculado (diferença até R$ 1,00), registrando que foi automático.
--  3) fat_vinculo_revisar: justificar ou ignorar um alerta de vínculo (por mês e contrato); o alerta revisado sai dos contadores e fica listado em “revisados” com a nota.
--  4) Análise de faturamento (por CNPJ): fn_fat_vinculos traz a crítica do CNPJ do contrato (variação, conferida, motivo) e o alerta analise_critica (crítica ainda não conferida).
-- fn_fat_vinculos e fn_fat_painel são recriadas com as colunas novas. Pode ser rodado de novo sem erro.

-- Os vínculos e a Análise de faturamento filtram os títulos por mês de emissão
create index if not exists ix_titulos_emissao on public.titulos (emissao);

create table if not exists public.fat_reajustes_aplicados (
  contrato        text not null,
  ciclo_competencia date not null,
  fator           numeric not null,
  itens           int not null default 0,
  somente_marcado boolean not null default false,
  aplicado_em     timestamptz not null default now(),
  aplicado_por    uuid,
  aplicado_por_nome text,
  primary key (contrato, ciclo_competencia)
);
alter table public.fat_reajustes_aplicados enable row level security;
drop policy if exists fat_reajustes_aplicados_select on public.fat_reajustes_aplicados;
create policy fat_reajustes_aplicados_select on public.fat_reajustes_aplicados for select to authenticated using ((select public.is_member()));

create table if not exists public.fat_vinculo_revisoes (
  competencia date not null check (competencia = date_trunc('month', competencia)::date),
  contrato    text not null,
  alerta      text not null,
  status      text not null check (status in ('justificado', 'ignorado')),
  nota        text,
  por         uuid,
  por_nome    text,
  em          timestamptz not null default now(),
  primary key (competencia, contrato, alerta)
);
alter table public.fat_vinculo_revisoes enable row level security;
drop policy if exists fat_vinculo_revisoes_select on public.fat_vinculo_revisoes;
create policy fat_vinculo_revisoes_select on public.fat_vinculo_revisoes for select to authenticated using ((select public.is_member()));

-- Vínculos por contrato (recriada com reajuste, análise, lançado sugerido e revisões)
drop function if exists public.fn_fat_vinculos(date);
create function public.fn_fat_vinculos(p_competencia date) returns table (
  contrato text,
  emitido numeric, qtd_titulos int, notas text,
  anual_total numeric, anual_faturado boolean, anual_valor_faturado numeric, anual_alerta text,
  ren_competencia date, ren_status text, ren_valor_antigo numeric, ren_valor_novo numeric, ren_indice text, ren_taxa numeric, ren_isento boolean, ren_nova_vigencia date,
  ren_reajuste_pct numeric, ren_reajuste_aplicado boolean, ren_reajuste_aplicado_em timestamptz,
  conc_id bigint, conc_tipo text, conc_pct numeric, conc_inicio date, conc_fim date, conc_situacao text, conc_qtd int, desconto_itens_pct numeric,
  analise_critica text, analise_variacao numeric, analise_conferido boolean, analise_motivo text,
  lancado_sugerido boolean,
  alertas text[], revisados jsonb)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  v as (select x.* from public.vw_fat_contratos x where x.competencia = (select comp from c)),
  em as (
    select t.numero_contrato as contrato, round(sum(t.valor_conta), 2) as emitido, count(*)::int as qtd, string_agg(distinct nullif(t.nota_fiscal, ''), ', ') as notas
      from public.titulos t
     where t.numero_contrato is not null and t.emissao >= (select comp from c) and t.emissao < ((select comp from c) + interval '1 month')::date and t.situacao not ilike 'cancel%'
     group by t.numero_contrato),
  an as (select a.contrato, a.total_calculado, a.faturado, a.valor_faturado, a.alerta from public.fn_anuais_mes(p_competencia) a),
  ren as (
    select distinct on (r.numero_contrato) r.numero_contrato as contrato, r.competencia, r.status, r.valor_antigo, r.valor_novo, r.indice, r.taxa, r.isento_reajuste, r.nova_vigencia
      from public.vw_renovacao_pipeline r
     where r.competencia <= (select comp from c) and r.competencia >= ((select comp from c) - interval '12 months')::date
     order by r.numero_contrato, r.competencia desc),
  rj as (select r.contrato, r.ciclo_competencia, r.aplicado_em from public.fat_reajustes_aplicados r),
  cnpjs as (select k.numero as contrato, k.cnpj from public.contratos k join v on v.contrato = k.numero),
  anf as (select a.cnpj, a.critica, a.variacao, a.conferido, a.motivo from public.fn_analise_faturamento(p_competencia) a),
  conc as (
    select distinct on (z.contrato) z.contrato, z.id, z.tipo, z.pct, z.mes_inicio, z.mes_fim, z.situacao
      from (select cn.contrato, x.id, x.tipo, x.pct, x.mes_inicio, x.mes_fim, x.situacao
              from cnpjs cn
              join public.vw_concessoes x on (x.contrato = cn.contrato or (x.contrato is null and x.cnpj = cn.cnpj and (select count(*) from cnpjs c2 where c2.cnpj = cn.cnpj) = 1))
             where x.situacao in ('aprovada', 'finalizada') and x.mes_inicio <= (select comp from c) and x.mes_fim >= (select comp from c)) z
     order by z.contrato, z.pct desc, z.id desc),
  conc_n as (select z.contrato, count(*)::int as n from (
    select cn.contrato from cnpjs cn join public.vw_concessoes x on (x.contrato = cn.contrato or (x.contrato is null and x.cnpj = cn.cnpj and (select count(*) from cnpjs c2 where c2.cnpj = cn.cnpj) = 1))
     where x.situacao in ('aprovada', 'finalizada') and x.mes_inicio <= (select comp from c) and x.mes_fim >= (select comp from c)) z group by z.contrato),
  di as (
    select i.contrato, max(i.desconto_pct) as pct from public.fat_itens i, c
     where i.status in ('ATIVO', 'SUSPENSO') and i.contrato is not null and i.desconto_pct is not null
       and c.comp >= coalesce(date_trunc('month', i.desconto_inicio)::date, c.comp) and (i.desconto_fim is null or c.comp <= i.desconto_fim)
     group by i.contrato),
  rv as (select r.contrato, r.alerta, r.status, r.nota, r.por_nome, r.em from public.fat_vinculo_revisoes r where r.competencia = (select comp from c)),
  x as (
    select v.contrato as contrato, v.faturado as lancado_flag, v.anual, v.anual_fatura_no_mes, v.valor_novo,
           em.emitido, em.qtd, em.notas,
           an.contrato as an_contrato, an.total_calculado, an.faturado as an_faturado, an.valor_faturado, an.alerta as an_alerta,
           ren.competencia as ren_comp, ren.status as ren_status, ren.valor_antigo, ren.valor_novo as ren_valor_novo, ren.indice, ren.taxa, ren.isento_reajuste, ren.nova_vigencia,
           rj.aplicado_em as rj_em, (rj.contrato is not null) as rj_aplicado,
           conc.id as conc_id, conc.tipo, conc.pct, conc.mes_inicio, conc.mes_fim, conc.situacao as conc_situacao, coalesce(conc_n.n, 0) as conc_qtd, di.pct as di_pct,
           anf.critica, anf.variacao, anf.conferido as anf_conferido, anf.motivo as anf_motivo,
           (not v.faturado and em.emitido is not null and v.valor_novo > 0 and abs(em.emitido - v.valor_novo) <= 1 and (not v.anual or v.anual_fatura_no_mes)) as sugerido,
           array_remove(array[
             case when em.emitido is not null and (not v.anual or v.anual_fatura_no_mes) and abs(em.emitido - v.valor_novo) > 1 then 'emitido_diverge' end,
             case when v.faturado and em.emitido is null then 'lancado_sem_titulo' end,
             case when v.anual_fatura_no_mes and an.contrato is not null and abs(v.valor_novo - an.total_calculado) > 1 then 'anual_diverge' end,
             case when v.anual_fatura_no_mes and not coalesce(an.faturado, false) then 'anual_nao_faturado' end,
             case when ren.competencia = (select comp from c) and ren.status <> 'renovado' then 'renovacao_pendente' end,
             case when ren.status = 'renovado' and ren.competencia >= ((select comp from c) - interval '2 months')::date and v.etapa in ('Constantes', 'Pré-notas') and abs(v.valor_novo - ren.valor_novo) > 1 then 'renovacao_valor_diferente' end,
             case when ren.status = 'renovado' and ren.competencia >= ((select comp from c) - interval '1 month')::date and abs(coalesce(ren.valor_novo, ren.valor_antigo) - ren.valor_antigo) > 0.01 and rj.contrato is null then 'reajuste_nao_aplicado' end,
             case when conc.id is not null and (di.pct is null or di.pct < conc.pct - 0.0005) then 'concessao_nao_aplicada' end,
             case when di.pct is not null and conc.id is null then 'desconto_sem_concessao' end,
             case when anf.critica is not null and not anf.conferido then 'analise_critica' end
           ], null) as brutos
      from v
      left join em on em.contrato = v.contrato
      left join an on an.contrato = v.contrato
      left join ren on ren.contrato = v.contrato
      left join rj on rj.contrato = ren.contrato and rj.ciclo_competencia = ren.competencia
      left join conc on conc.contrato = v.contrato
      left join conc_n on conc_n.contrato = v.contrato
      left join di on di.contrato = v.contrato
      left join cnpjs on cnpjs.contrato = v.contrato
      left join anf on anf.cnpj = cnpjs.cnpj)
  select x.contrato,
         x.emitido, x.qtd, x.notas,
         x.total_calculado, x.an_faturado, x.valor_faturado, x.an_alerta,
         x.ren_comp, x.ren_status, x.valor_antigo, x.ren_valor_novo, x.indice, x.taxa, x.isento_reajuste, x.nova_vigencia,
         case when x.valor_antigo > 0 and x.ren_valor_novo is not null then round(x.ren_valor_novo / x.valor_antigo - 1, 6) end, x.rj_aplicado, x.rj_em,
         x.conc_id, x.tipo, x.pct, x.mes_inicio, x.mes_fim, x.conc_situacao, x.conc_qtd, x.di_pct,
         x.critica, x.variacao, x.anf_conferido, x.anf_motivo,
         x.sugerido,
         coalesce((select array_agg(a) from unnest(x.brutos) a where not exists (select 1 from rv where rv.contrato = x.contrato and rv.alerta = a)), '{}'::text[]),
         coalesce((select jsonb_agg(jsonb_build_object('alerta', rv.alerta, 'status', rv.status, 'nota', rv.nota, 'por', rv.por_nome, 'em', rv.em) order by rv.alerta)
                     from rv where rv.contrato = x.contrato and rv.alerta = any (x.brutos)), '[]'::jsonb)
    from x
   order by x.contrato
$$;

-- Aplica (ou só marca) o reajuste de um ciclo de renovação concluído nos preços dos itens do contrato.
create or replace function public.fat_aplicar_reajuste(p_contrato text, p_ciclo date, p_somente_marcar boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare x record; r record; v_f numeric; v_n int := 0; v_u int := 0; v_nome text; v_c jsonb;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para corrigir o cadastro do faturamento.' using errcode = '42501'; end if;
  select y.numero_contrato, y.competencia, y.status, y.valor_antigo, y.valor_novo into x from public.vw_renovacao_pipeline y where y.numero_contrato = p_contrato and y.competencia = date_trunc('month', p_ciclo)::date;
  if not found then raise exception 'Ciclo de renovação de % em % não encontrado.', p_contrato, to_char(p_ciclo, 'MM/YYYY'); end if;
  if x.status <> 'renovado' then raise exception 'A renovação ainda não foi concluída (situação: %): conclua as etapas antes de aplicar o reajuste.', x.status; end if;
  if x.valor_antigo is null or x.valor_antigo <= 0 or x.valor_novo is null then raise exception 'A renovação não tem valor antigo e novo definidos.'; end if;
  if exists (select 1 from public.fat_reajustes_aplicados a where a.contrato = p_contrato and a.ciclo_competencia = x.competencia) then raise exception 'O reajuste desta renovação já foi aplicado.'; end if;
  v_f := x.valor_novo / x.valor_antigo;
  if not p_somente_marcar and abs(v_f - 1) > 0.000001 then
    for r in select i.* from public.fat_itens i where i.contrato = p_contrato and i.status in ('ATIVO', 'SUSPENSO') order by i.id loop
      v_c := '{}'::jsonb;
      if r.valor_fixo is not null then v_c := v_c || jsonb_build_object('valor_fixo', round(r.valor_fixo * v_f, 2)); end if;
      if r.placa_fixo is not null then v_c := v_c || jsonb_build_object('placa_fixo', round(r.placa_fixo * v_f, 4)); end if;
      if r.kit_valor is not null then v_c := v_c || jsonb_build_object('kit_valor', round(r.kit_valor * v_f, 2)); end if;
      if r.fx1_valor is not null then v_c := v_c || jsonb_build_object('fx1_valor', round(r.fx1_valor * v_f, 4)); end if;
      if r.fx2_valor is not null then v_c := v_c || jsonb_build_object('fx2_valor', round(r.fx2_valor * v_f, 4)); end if;
      if r.fx3_valor is not null then v_c := v_c || jsonb_build_object('fx3_valor', round(r.fx3_valor * v_f, 4)); end if;
      if r.fx4_valor is not null then v_c := v_c || jsonb_build_object('fx4_valor', round(r.fx4_valor * v_f, 4)); end if;
      if r.fx5_valor is not null then v_c := v_c || jsonb_build_object('fx5_valor', round(r.fx5_valor * v_f, 4)); end if;
      v_n := v_n + 1;
      if v_c <> '{}'::jsonb then perform public.fat_atualizar_item(r.id, v_c); v_u := v_u + 1; end if;
    end loop;
  end if;
  select coalesce(nome, email) into v_nome from public.profiles where id = auth.uid();
  insert into public.fat_reajustes_aplicados (contrato, ciclo_competencia, fator, itens, somente_marcado, aplicado_por, aplicado_por_nome)
  values (p_contrato, x.competencia, round(v_f, 6), v_u, p_somente_marcar or abs(v_f - 1) <= 0.000001, auth.uid(), v_nome);
  return jsonb_build_object('fator', round(v_f, 6), 'itens_do_contrato', v_n, 'itens_atualizados', v_u, 'somente_marcado', p_somente_marcar);
end $$;

-- Marca como lançado os contratos cujo emitido no Omie confere com o calculado.
create or replace function public.fat_marcar_lancados_automatico(p_competencia date) returns int
language plpgsql security definer set search_path = public as $$
declare v_comp date := date_trunc('month', p_competencia)::date; v_n int;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para registrar o andamento do faturamento.' using errcode = '42501'; end if;
  with s as (select x.contrato from public.fn_fat_vinculos(v_comp) x where x.lancado_sugerido),
  ins as (
    insert into public.fat_andamento (competencia, contrato, faturado, faturado_por, faturado_em, nota)
    select v_comp, s.contrato, true, 'Automático (emitido no Omie = calculado)', now(), 'Emitido no Omie confere com o calculado' from s
    on conflict (competencia, contrato) do update set faturado = true, faturado_por = excluded.faturado_por, faturado_em = excluded.faturado_em,
      nota = coalesce(public.fat_andamento.nota, excluded.nota)
     where not public.fat_andamento.faturado
    returning 1)
  select count(*) into v_n from ins;
  return v_n;
end $$;

-- Justifica ou ignora um alerta de vínculo (status nulo reabre o alerta).
create or replace function public.fat_vinculo_revisar(p_competencia date, p_contrato text, p_alerta text, p_status text, p_nota text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_comp date := date_trunc('month', p_competencia)::date; v_nome text;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para revisar os vínculos do faturamento.' using errcode = '42501'; end if;
  if p_alerta not in ('emitido_diverge', 'lancado_sem_titulo', 'anual_diverge', 'anual_nao_faturado', 'renovacao_pendente', 'renovacao_valor_diferente', 'reajuste_nao_aplicado', 'concessao_nao_aplicada', 'desconto_sem_concessao', 'analise_critica') then
    raise exception 'Alerta inválido: %.', p_alerta;
  end if;
  if p_status is null then
    delete from public.fat_vinculo_revisoes where competencia = v_comp and contrato = p_contrato and alerta = p_alerta;
    return;
  end if;
  if p_status not in ('justificado', 'ignorado') then raise exception 'Use justificado ou ignorado.'; end if;
  if p_status = 'justificado' and nullif(trim(coalesce(p_nota, '')), '') is null then raise exception 'Informe a justificativa.'; end if;
  select coalesce(nome, email) into v_nome from public.profiles where id = auth.uid();
  insert into public.fat_vinculo_revisoes (competencia, contrato, alerta, status, nota, por, por_nome) values (v_comp, p_contrato, p_alerta, p_status, nullif(trim(coalesce(p_nota, '')), ''), auth.uid(), v_nome)
  on conflict (competencia, contrato, alerta) do update set status = excluded.status, nota = excluded.nota, por = excluded.por, por_nome = excluded.por_nome, em = now();
end $$;

-- Painel do ciclo (sem os vínculos: a tela conta os alertas a partir de fn_fat_vinculos, que já baixa; assim a Análise de faturamento não é recalculada duas vezes)
create or replace function public.fn_fat_painel(p_competencia date) returns jsonb
language sql stable as $$
  with ex as (select e.tipo, e.revisada, e.severidade from public.fat_excecoes(p_competencia) e where e.tipo in ('unidade_nova', 'ativo_fora_operacao', 'uso_sem_cobranca', 'ativo_sem_uso')),
  pe as (
    select jsonb_object_agg(k.etapa, k.n) as j from (
      select v.etapa, count(*) as n from public.vw_fat_contratos v
       where v.competencia = date_trunc('month', p_competencia)::date and not (v.anual and not v.anual_fatura_no_mes)
         and (v.qtd_alteradas > 0 or abs(v.diferenca_referencia) > 0.5 or v.pendentes_manuais > 0)
       group by v.etapa) k)
  select jsonb_build_object(
    'progresso', public.fn_fat_conferencia_progresso(p_competencia),
    'por_etapa', coalesce((select j from pe), '{}'::jsonb),
    'unidades_novas', (select count(*) from ex where tipo = 'unidade_nova' and not revisada and severidade = 'alerta'),
    'situacao_alertas', (select count(*) from ex where tipo in ('ativo_fora_operacao', 'uso_sem_cobranca', 'ativo_sem_uso') and not revisada and severidade = 'alerta'),
    'unidades_sem_contrato', (select count(*) from public.fn_fat_unidades_contrato(p_competencia) u where u.situacao in ('sem_contrato', 'inexistente') and (not u.nova or (u.usada_para = 'OPERACIONAL' and u.placas > 0))),
    'consultas_implantacao', (select count(*) from public.fn_fat_contratos_nunca_faturaram(p_competencia) n where n.implantacao is null))
$$;

revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;
revoke execute on function public.fat_itens_historico_trg() from authenticated;
revoke execute on function public.fat_itens_contrato_padrao_trg() from authenticated;
do $$ begin revoke execute on function public.fat_itens_projeto_contrato_trg() from authenticated; exception when undefined_function then null; end $$;
revoke execute on function public.casos_titulos_trg() from authenticated;

notify pgrst, 'reload schema';

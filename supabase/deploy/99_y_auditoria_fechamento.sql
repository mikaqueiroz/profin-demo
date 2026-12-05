-- ProFin — atualização 0123 (correções da auditoria do fechamento: RJ por cliente, perdas, regra do vencido e atualização do mês fechado). Para bancos que JÁ rodaram 0122. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0123 — Correções da auditoria do fechamento de outubro/2026 (comparado com o Omie).
--   • Recuperação Judicial passa a ser do CLIENTE (CNPJ): se um título dele está na conta “Recuperação Judicial”, todos os títulos do CNPJ são RJ. Corrige o total de RJ
--     e a “Taxa de inadimplência - sem RJ”, que ficavam subestimados quando só parte dos títulos do cliente estava nessa conta (Sarah & Munira: 5.203,50 → 9.630,55).
--   • Inadimplência: o título ainda marcado “Vence hoje” / “A vencer” no dia do fechamento NÃO conta como vencido por padrão (só “Atrasado” e “Recebido parcialmente”), que é o que
--     reproduz o Omie. O parâmetro fechamento_vence_hoje_conta (1) volta a regra da 0028 (conta o que ainda aparece como “Vence hoje” e a previsão não passou do mês).
--   • Perdas: a baixa por perda sem nota fiscal passa a entrar em “Perdas” (antes saía de “Recebidos” e sumia); o lançamento manual com a mesma NF de uma perda da planilha, do
--     cartório ou do Omie deixa de contar em dobro; fn_perdas_possiveis_duplicadas(mês) aponta lançamentos manuais sem NF com o valor de uma perda do sistema.
--   • fn_fechamento_refazer(competência): atualiza num mês já fechado só os indicadores corrigidos (perdas, RJ total e RJ 30–180 dias, taxa sem RJ, recuperação de inadimplência e NFs
--     canceladas), mantendo os saldos congelados. Só administrador, só meses fechados dos últimos 4 meses. Devolve antes e depois.
-- Pode ser rodado de novo sem erro.

insert into public.parametros (chave, valor, descricao, grupo, vigente_desde) values
  ('fechamento_vence_hoje_conta', 0, 'Fechamento: 1 = o título que ainda aparece como “Vence hoje” / “A vencer” no último dia do mês conta como vencido; 0 = só “Atrasado” e “Recebido parcialmente”', 'fechamento', date '2000-01-01')
on conflict do nothing;

create or replace function public.fn_fechamento_calculo(p_de date, p_ate date)
returns table (competencia date, indicadores jsonb)
language sql stable as $$
  with
  p as (
    select date_trunc('month', least(p_de, p_ate))::date    as de,
           date_trunc('month', greatest(p_de, p_ate))::date as ate,
           date_trunc('month', public.hoje())::date         as atual
  ),
  -- um mês antes do primeiro entra só para a "recuperação de inadimplência" (saldo do mês anterior)
  mm as (
    select d::date as m,
           least(((d + interval '1 month')::date - 1), public.hoje())                         as fim,
           case when d::date < p.atual or public.hoje() >= ((d + interval '1 month')::date - 1)
                then ((d + interval '1 month')::date)          -- mês passado, ou fechamento no último dia: vencido = vencimento até o último dia do mês
                else public.hoje() end                          as corte
      from p, generate_series(p.de - interval '1 month', p.ate, interval '1 month') d
  ),
  -- Recuperação Judicial é do CLIENTE: se algum título do CNPJ está na conta “Recuperação Judicial” do Omie, todos os títulos dele são de RJ
  rjc as (select distinct t.cnpj from public.titulos t where coalesce(t.conta_corrente, '') ilike 'recupera%judicial%'),
  -- parâmetro fechamento_vence_hoje_conta (0 = só “Atrasado” e “Recebido parcialmente” contam; 1 = também o que ainda aparece como “Vence hoje” / “A vencer” no dia do fechamento)
  cfg as (select coalesce(public.param('fechamento_vence_hoje_conta'), 0) > 0 as vh),
  tit as materialized (
    select t.vencimento, t.ultimo_recebimento as rec, t.previsao_recebimento as prev, lower(trim(t.situacao)) as sit, t.valor_conta, t.valor_a_receber,
           (t.cnpj in (select r.cnpj from rjc r)) as rj
      from public.titulos t
     where lower(t.situacao) not like '%cancelad%' and public.fn_categoria_operacional(t.categoria)
  ),
  -- posição dos vencidos ao fim de cada mês (mês corrente: hoje)
  sv as (
    select mm.m,
           coalesce(sum(s.saldo), 0)                                                                    as acum,
           coalesce(sum(s.saldo) filter (where s.vencimento >= mm.m), 0)                                as mes,
           coalesce(sum(s.saldo) filter (where mm.corte - s.vencimento between 30 and 180), 0)         as a30,
           count(s.saldo)::int                                                                          as qtd,
           coalesce(sum(s.saldo) filter (where s.rj), 0)                                                as rjt,
           coalesce(sum(s.saldo) filter (where s.rj and mm.corte - s.vencimento between 30 and 180), 0) as rj30
      from mm
      left join lateral (
        select t.vencimento, t.rj, case when t.sit = 'recebido' then t.valor_conta else t.valor_a_receber end as saldo
          from tit t
         where t.vencimento < mm.corte
           and case when t.sit = 'recebido' then t.rec is not null and t.rec > mm.fim
                    else (t.sit like 'atrasad%' or t.sit like 'recebido parcialmente%'
                          or ((select vh from cfg) and (t.sit like 'vence hoje%' or t.sit like 'a vencer%') and (t.prev is null or t.prev <= mm.fim)))   -- (opcional) ainda não marcado como atrasado no dia do fechamento
                         and t.valor_a_receber > 0 end
      ) s on true
     group by mm.m
  ),
  -- recebimentos por mês do último recebimento
  rc as (
    select date_trunc('month', x.ultimo_recebimento)::date as m,
           coalesce(sum(x.v) filter (where x.op), 0)                                                    as bruto,
           coalesce(sum(x.v) filter (where x.perda), 0)                                                 as perda_omie,
           coalesce(sum(x.juros), 0)                                                                    as juros,
           coalesce(sum(x.v) filter (where x.op and not x.perda and x.dias between 1 and 5), 0)         as f1,
           coalesce(sum(x.v) filter (where x.op and not x.perda and x.dias between 6 and 10), 0)        as f2,
           coalesce(sum(x.v) filter (where x.op and not x.perda and x.dias between 11 and 15), 0)       as f3,
           coalesce(sum(x.v) filter (where x.op and not x.perda and x.dias between 16 and 30), 0)       as f4,
           coalesce(sum(x.v) filter (where x.op and not x.perda and x.dias between 31 and 60), 0)       as f5,
           coalesce(sum(x.v) filter (where x.op and not x.perda and x.dias between 61 and 90), 0)       as f6,
           coalesce(sum(x.v) filter (where x.op and not x.perda and x.dias >= 91), 0)                   as f7
      from (select t.ultimo_recebimento, coalesce(t.valor_recebido, t.valor_conta) as v, t.juros_multa as juros,
                   public.fn_categoria_operacional(t.categoria) as op, coalesce(t.conta_corrente, '') ilike '%perda%' as perda,
                   t.ultimo_recebimento - t.vencimento as dias
              from public.titulos t, p
             where lower(trim(t.situacao)) = 'recebido'
               and t.ultimo_recebimento between p.de and ((p.ate + interval '1 month')::date - 1)) x
     group by 1
  ),
  pe as (select v.mes as m, sum(v.valor) as v from public.vw_perdas_mes v where v.mes is not null group by v.mes),
  ds as (select c.mes as m, sum(c.desconto_concedido) as v from public.fn_concessoes_mensal((select de from p), (select ate from p)) c where c.mes is not null group by c.mes),
  -- renegociação: vencem no mês e (nota REN0000 ou previsão de recebimento em outro mês)
  rg as (
    select date_trunc('month', t.vencimento)::date as m,
           coalesce(sum(t.valor_conta) filter (where t.nota_fiscal ~* '^REN[0-9]'), 0) as ren,
           coalesce(sum(t.valor_conta) filter (where (t.nota_fiscal is null or t.nota_fiscal !~* '^REN[0-9]')
                                                 and t.previsao_recebimento is not null
                                                 and date_trunc('month', t.previsao_recebimento) <> date_trunc('month', t.vencimento)), 0) as prorr
      from public.titulos t, p
     where lower(t.situacao) not like '%cancelad%' and t.vencimento between p.de and ((p.ate + interval '1 month')::date - 1)
     group by 1
  ),
  nf as (select date_trunc('month', n.data_emissao)::date as m, count(*)::int as qtd from public.nf_cancelamentos n where n.origem <> 'omie' group by 1),
  fl as (select exists (select 1 from public.titulos t where t.previsao_recebimento is not null) as tem_prev,
                exists (select 1 from public.nf_cancelamentos n where n.origem <> 'omie') as tem_nf),
  ca as (select jsonb_build_object('ativos',     count(*) filter (where k.situacao = 'Ativo'),
                                   'suspensos',  count(*) filter (where k.situacao = 'Suspenso'),
                                   'cancelados', count(*) filter (where k.situacao = 'Cancelado')) as j
           from public.contratos k)
  ,
  calc as (
    select mm.m, mm.fim, p.atual,
           coalesce(rc.bruto, 0) - coalesce(rc.perda_omie, 0) as rec,
           coalesce(rc.f1, 0) as f1, coalesce(rc.f2, 0) as f2, coalesce(rc.f3, 0) as f3, coalesce(rc.f4, 0) as f4,
           coalesce(rc.f5, 0) as f5, coalesce(rc.f6, 0) as f6, coalesce(rc.f7, 0) as f7, coalesce(rc.juros, 0) as juros,
           sv.acum, sv.mes, sv.a30, sv.qtd, sv.rjt, sv.rj30, coalesce(sa.acum, 0) as acum_ant,
           coalesce(pe.v, 0) as perdas, coalesce(ds.v, 0) as desconto, coalesce(rg.ren, 0) as ren, coalesce(rg.prorr, 0) as prorr, coalesce(nf.qtd, 0) as nfs,
           fl.tem_prev, fl.tem_nf, ca.j as ctr_atual, fc.ativos, fc.suspensos, fc.cancelados, fc.competencia as fc_comp
      from mm
      cross join p cross join fl cross join ca
      join sv on sv.m = mm.m
      left join sv sa on sa.m = (mm.m - interval '1 month')::date
      left join rc on rc.m = mm.m
      left join pe on pe.m = mm.m
      left join ds on ds.m = mm.m
      left join rg on rg.m = mm.m
      left join nf on nf.m = mm.m
      left join public.fechamento_contratos fc on fc.competencia = mm.m
     where mm.m >= p.de
  )
  select c.m,
         jsonb_build_object(
           'competencia', c.m,
           'data_corte', c.fim,
           'previsao_recebimento', round(c.rec + c.mes, 2),
           'recebidos_total', round(c.rec, 2),
           'pct_recebimento', case when c.rec + c.mes > 0 then round(c.rec / (c.rec + c.mes), 6) end,
           'recebimento_atraso', round(c.f1 + c.f2 + c.f3 + c.f4 + c.f5 + c.f6 + c.f7, 2),
           'pct_recebimento_atraso', case when c.rec + c.mes > 0 then round((c.f1 + c.f2 + c.f3 + c.f4 + c.f5 + c.f6 + c.f7) / (c.rec + c.mes), 6) end,
           'atraso_faixas', jsonb_build_array(
               jsonb_build_object('faixa', 'De 1 a 5 dias',    'valor', round(c.f1, 2)),
               jsonb_build_object('faixa', 'De 6 a 10 dias',   'valor', round(c.f2, 2)),
               jsonb_build_object('faixa', 'De 11 a 15 dias',  'valor', round(c.f3, 2)),
               jsonb_build_object('faixa', 'De 16 a 30 dias',  'valor', round(c.f4, 2)),
               jsonb_build_object('faixa', 'De 31 a 60 dias',  'valor', round(c.f5, 2)),
               jsonb_build_object('faixa', 'De 61 a 90 dias',  'valor', round(c.f6, 2)),
               jsonb_build_object('faixa', 'Acima de 91 dias', 'valor', round(c.f7, 2))),
           'perdas', round(c.perdas, 2),
           'juros_multa_recebidos', round(c.juros, 2),
           'saldo_inadimplencia_acumulado', round(c.acum, 2),
           'saldo_inadimplencia_mes', round(c.mes, 2),
           'saldo_30_180', round(c.a30, 2),
           'qtd_titulos_vencidos', c.qtd,
           'ticket_medio', case when c.qtd > 0 then round(c.acum / c.qtd, 2) end,
           'pct_inadimplencia_mes', case when c.rec + c.mes > 0 then round(c.mes / (c.rec + c.mes), 6) end,
           'taxa_inadimplencia', case when c.rec + c.mes > 0 then round(c.a30 / (c.rec + c.mes), 6) end,
           'taxa_inadimplencia_sem_rj', case when c.rec + c.mes > 0 then round((c.a30 - c.rj30) / (c.rec + c.mes), 6) end,
           'recuperacao_judicial_total', round(c.rjt, 2),
           'saldo_rj_30_180', round(c.rj30, 2),
           'recuperacao_inadimplencia', round(c.acum_ant + c.mes - c.acum - c.perdas, 2),
           'desconto_concedido', round(c.desconto, 2),
           'renegociacao', round(c.ren + c.prorr, 2),
           'renegociacao_ren', round(c.ren, 2),
           'renegociacao_prorrogados', round(c.prorr, 2),
           'renegociacao_sem_previsao', not c.tem_prev,
           'nfs_canceladas', case when c.tem_nf then c.nfs end,
           'contratos', case when c.m = c.atual then c.ctr_atual
                             when c.fc_comp is not null then jsonb_build_object('ativos', c.ativos, 'suspensos', c.suspensos, 'cancelados', c.cancelados) end
         )
    from calc c
   order by c.m
$$;

create or replace view public.vw_perdas with (security_invoker = true) as
with fonte as (
  select p.nota_fiscal, p.cliente as cliente_origem, p.valor, p.mes_baixa, 'planilha'::text as origem, null::bigint as lancamento_id, null::text as descricao, null::text as t_cnpj, null::text as t_contrato, null::date as t_venc from public.perdas p
  union all
  select ct.nota_fiscal, ct.cliente_origem, ct.perda_valor, ct.perda_mes, 'cartorio'::text, null::bigint, null::text, null::text, null::text, null::date
    from public.cartorio ct
   where ct.perda and not exists (select 1 from public.perdas p where p.nota_fiscal = ct.nota_fiscal)
  union all
  select t.nota_fiscal, null, t.valor_conta, date_trunc('month', t.ultimo_recebimento)::date, 'omie'::text, null::bigint, null::text, t.cnpj, t.numero_contrato, t.vencimento
    from public.vw_titulos t
   -- a baixa por perda sem nota fiscal também conta (antes sumia: saía de “Recebidos” e não entrava em “Perdas”)
   where coalesce(t.conta_corrente, '') ilike '%perda%'
     and not exists (select 1 from public.perdas p where p.nota_fiscal = t.nota_fiscal)
     and not exists (select 1 from public.cartorio ct where ct.nota_fiscal = t.nota_fiscal and ct.perda)
  union all
  -- lançamento manual com a mesma nota fiscal de uma perda que já vem da planilha, do cartório ou do Omie é duplicidade: vale a fonte do sistema
  select m.nota_fiscal, m.cliente, m.valor, m.mes_baixa, 'manual'::text, m.id, m.descricao, null::text, null::text, null::date from public.perdas_manuais m
   where m.nota_fiscal is null
      or (not exists (select 1 from public.perdas p where p.nota_fiscal = m.nota_fiscal)
          and not exists (select 1 from public.cartorio ct2 where ct2.nota_fiscal = m.nota_fiscal and ct2.perda)
          and not exists (select 1 from public.vw_titulos t2 where t2.nota_fiscal = m.nota_fiscal and coalesce(t2.conta_corrente, '') ilike '%perda%'))
)
select f.nota_fiscal,
       coalesce(c.nome_fantasia, c.razao_social, f.cliente_origem, ct.cliente_origem) as cliente,
       coalesce(t.cnpj, f.t_cnpj)                                                    as cnpj,
       coalesce(t.numero_contrato, f.t_contrato, ct.contrato_origem)                 as numero_contrato,
       coalesce(t.vencimento, f.t_venc, ct.vencimento_origem)                        as vencimento,
       round(coalesce(nullif(f.valor, 0), t.valor_conta, ct.valor_origem, 0), 2)     as valor,
       f.mes_baixa, f.origem,
       (ct.nota_fiscal is not null)                                                  as no_cartorio,
       coalesce(ct.carta_anuencia, false)                                            as carta_anuencia,
       ct.protestado_sustado,
       coalesce(ct.enviado_assessoria, false)                                        as enviado_assessoria,
       f.lancamento_id, f.descricao
  from fonte f
  left join lateral (select v.cnpj, v.numero_contrato, v.vencimento, v.valor_conta
                       from public.vw_titulos v where v.nota_fiscal = f.nota_fiscal order by v.vencimento limit 1) t on true
  left join public.clientes c on c.cnpj = coalesce(t.cnpj, f.t_cnpj)
  left join public.cartorio ct on ct.nota_fiscal = f.nota_fiscal;

create or replace function public.fn_perdas_possiveis_duplicadas(p_mes date) returns table (id bigint, descricao text, valor numeric, motivo text)
language sql stable as $$
  select m.id, m.descricao, m.valor, 'mesmo valor de uma perda do sistema no mês'::text
    from public.perdas_manuais m
   where m.nota_fiscal is null and m.mes_baixa = date_trunc('month', p_mes)::date
     and (exists (select 1 from public.vw_perdas p where p.origem <> 'manual' and p.mes_baixa = m.mes_baixa and p.valor = m.valor)
          or m.valor = (select sum(p.valor) from public.vw_perdas p where p.origem <> 'manual' and p.mes_baixa = m.mes_baixa))
$$;

create or replace function public.fn_fechamento_refazer(p_competencia date) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_ini date := date_trunc('month', p_competencia)::date;
  v_atual date := date_trunc('month', public.hoje())::date;
  v_orig text := coalesce(current_setting('profin.hoje', true), '');
  v_old jsonb; v_new jsonb; v_calc jsonb; v_base numeric;
begin
  if not public.has_role('admin') then raise exception 'Só o administrador atualiza os indicadores de um mês fechado.' using errcode = '42501'; end if;
  select s.indicadores -> 'fechamento' into v_old from public.snapshot_indicadores s where s.competencia = v_ini;
  if v_old is null then raise exception 'O mês % não tem fechamento com detalhe para atualizar.', to_char(v_ini, 'MM/YYYY'); end if;
  if v_ini > v_atual or v_ini < (v_atual - interval '4 months')::date then raise exception 'Só dá para atualizar meses fechados dos últimos 4 meses.'; end if;
  if v_ini < v_atual then perform set_config('profin.hoje', ((v_ini + interval '1 month')::date - 1)::text, true); end if;
  v_calc := public.fn_fechamento_indicadores(v_ini);
  perform set_config('profin.hoje', v_orig, true);
  v_base := coalesce((v_old ->> 'recebidos_total')::numeric, 0) + coalesce((v_old ->> 'saldo_inadimplencia_mes')::numeric, 0);
  v_new := v_old || jsonb_build_object(
    'perdas', v_calc -> 'perdas',
    'recuperacao_judicial_total', v_calc -> 'recuperacao_judicial_total',
    'saldo_rj_30_180', v_calc -> 'saldo_rj_30_180',
    'nfs_canceladas', v_calc -> 'nfs_canceladas',
    'recuperacao_inadimplencia', round(coalesce((v_old ->> 'recuperacao_inadimplencia')::numeric, 0) + coalesce((v_old ->> 'perdas')::numeric, 0) - coalesce((v_calc ->> 'perdas')::numeric, 0), 2),
    'taxa_inadimplencia_sem_rj', case when v_base > 0 then round((coalesce((v_old ->> 'saldo_30_180')::numeric, 0) - coalesce((v_calc ->> 'saldo_rj_30_180')::numeric, 0)) / v_base, 6) end);
  update public.snapshot_indicadores set indicadores = jsonb_set(indicadores, '{fechamento}', v_new) where competencia = v_ini;
  return jsonb_build_object('competencia', v_ini,
    'antes',  jsonb_build_object('perdas', v_old -> 'perdas', 'rj_total', v_old -> 'recuperacao_judicial_total', 'taxa_sem_rj', v_old -> 'taxa_inadimplencia_sem_rj', 'nfs_canceladas', v_old -> 'nfs_canceladas', 'recuperacao', v_old -> 'recuperacao_inadimplencia'),
    'depois', jsonb_build_object('perdas', v_new -> 'perdas', 'rj_total', v_new -> 'recuperacao_judicial_total', 'taxa_sem_rj', v_new -> 'taxa_inadimplencia_sem_rj', 'nfs_canceladas', v_new -> 'nfs_canceladas', 'recuperacao', v_new -> 'recuperacao_inadimplencia'));
end $$;

grant execute on function public.fn_fechamento_refazer(date) to authenticated;
grant execute on function public.fn_perdas_possiveis_duplicadas(date) to authenticated;

notify pgrst, 'reload schema';
select public.registrar_versao(123, 'auditoria_fechamento_rj_perdas_vencido');

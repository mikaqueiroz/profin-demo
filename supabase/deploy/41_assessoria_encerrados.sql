-- ProFin — atualização 0041 (assessoria: processos encerrados, quitados e devolvidos, e histórico completo). Para bancos que JÁ rodaram 0040. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0041 — Assessoria de cobrança: processos encerrados (quitados e devolvidos) e histórico completo.
-- O relatório completo da assessoria traz TAMBÉM os títulos já encerrados (data de encerramento e motivo da devolução). Agora cada título tem uma
-- situação própria, e cada processo uma situação geral:
--   título: ativo (sem data de encerramento) · recuperado (encerrado por pagamento: à assessoria ou direto ao credor) · devolvido (encerrado sem pagamento:
--           prazo de permanência, solicitação do credor, protelação, empresa não localizada…) · saiu (estava ativo e sumiu do relatório seguinte);
--   processo: ativo · quitado · devolvido · saiu_do_relatorio.
-- A régua acompanha os processos ativos e também os devolvidos que ainda têm título em aberto no sistema (a cobrança voltou para a Prometa).
-- Substitui as visões e o resumo da 0040 (mesmos nomes). Pode ser rodado de novo sem erro.

drop view if exists public.vw_assessoria_processos;
drop view if exists public.vw_assessoria_titulos;

create view public.vw_assessoria_titulos with (security_invoker = true) as
select a.id, a.carteira, a.processo, a.cnpj, a.nome, a.cidade, a.estado, a.especie, a.titulo, a.parcela, a.dt_cadastro, a.vencimento,
       a.valor, a.repasse, a.saldo, a.repasse_capital, a.dias_vencidos_cadastro, a.motivo_devolucao, a.dt_encerrado, a.situacao_processo,
       a.dt_cadastro_processo, a.no_relatorio, a.primeira_vez, a.visto_em, a.saiu_em,
       (cl.cnpj is not null) as cliente_cadastrado,
       coalesce(cl.nome_fantasia, cl.razao_social, a.nome) as cliente,
       s.qtd as sistema_qtd, s.valor_aberto as sistema_valor_aberto,
       case when s.qtd is null or s.qtd = 0 then 'sem_vinculo' when s.valor_aberto > 0 then 'em_aberto' else 'quitado' end as situacao_sistema,
       coalesce(s.marcado, false) as marcado_sistema,
       case when a.dt_cadastro_processo is null then null else public.hoje() - a.dt_cadastro_processo end as dias_na_assessoria,
       case when a.vencimento is null then null else greatest(public.hoje() - a.vencimento, 0) end as dias_atraso,
       case when a.dt_encerrado is null and a.no_relatorio then 'ativo'
            when a.dt_encerrado is null then 'saiu'
            when coalesce(a.motivo_devolucao, '') ilike 'pagamento%' or lower(coalesce(a.situacao_processo, '')) = 'quitado' then 'recuperado'
            else 'devolvido' end as situacao_titulo
  from public.assessoria_titulos a
  left join public.clientes cl on cl.cnpj = a.cnpj
  left join lateral (
    select count(*) as qtd,
           coalesce(sum(t.valor_a_receber) filter (where t.em_aberto), 0) as valor_aberto,
           bool_or(coalesce(ct.enviado_assessoria, false)) as marcado
      from public.vw_titulos t
      left join public.cartorio ct on ct.nota_fiscal = t.nota_fiscal
     where t.cnpj = a.cnpj
       and not t.cancelado
       and (t.nota_fiscal = a.titulo or t.numero_documento = a.titulo or (t.vencimento = a.vencimento and t.valor_conta = a.valor))
  ) s on true;

create view public.vw_assessoria_processos with (security_invoker = true) as
with base as (
  select v.carteira, v.processo, v.cnpj,
         max(v.cliente) as cliente, max(v.cidade) as cidade, max(v.estado) as estado,
         bool_or(v.cliente_cadastrado) as cliente_cadastrado,
         -- totais do histórico do processo (títulos que sumiram do relatório sem encerramento ficam de fora)
         count(*) filter (where v.situacao_titulo <> 'saiu') as qtd_titulos,
         coalesce(sum(v.valor)  filter (where v.situacao_titulo <> 'saiu'), 0) as valor,
         coalesce(sum(v.repasse) filter (where v.situacao_titulo <> 'saiu'), 0) as repasse,
         coalesce(sum(v.saldo)  filter (where v.situacao_titulo <> 'saiu'), 0) as saldo,
         count(*) filter (where v.situacao_titulo = 'ativo')      as qtd_ativos,
         count(*) filter (where v.situacao_titulo = 'recuperado') as qtd_recuperados,
         count(*) filter (where v.situacao_titulo = 'devolvido')  as qtd_devolvidos,
         count(*) filter (where v.situacao_titulo = 'saiu')       as qtd_saiu,
         coalesce(sum(v.valor) filter (where v.situacao_titulo = 'ativo'), 0)     as valor_ativo,
         coalesce(sum(v.saldo) filter (where v.situacao_titulo = 'ativo'), 0)     as saldo_ativo,
         coalesce(sum(v.valor) filter (where v.situacao_titulo = 'devolvido'), 0) as valor_devolvido,
         coalesce(sum(v.saldo) filter (where v.situacao_titulo = 'devolvido'), 0) as saldo_devolvido,
         coalesce(sum(v.valor) filter (where v.situacao_titulo = 'saiu'), 0)      as valor_saiu,
         (array_agg(v.situacao_processo order by v.visto_em desc, v.id))[1] as situacao_processo,
         min(v.dt_cadastro_processo) as dt_cadastro_processo,
         max(v.dt_encerrado) as dt_encerrado,
         (array_agg(v.motivo_devolucao order by v.dt_encerrado desc nulls last, v.id) filter (where v.dt_encerrado is not null))[1] as motivo_devolucao,
         bool_or(v.no_relatorio) as no_relatorio,
         max(v.saiu_em) as saiu_em, min(v.primeira_vez) as primeira_vez, max(v.visto_em) as visto_em,
         -- idade de atraso que posiciona o processo na régua: títulos ativos e títulos devolvidos que seguem em aberto no sistema
         max(v.dias_atraso) filter (where v.situacao_titulo = 'ativo' or (v.situacao_titulo = 'devolvido' and v.situacao_sistema = 'em_aberto')) as maior_atraso,
         min(v.vencimento) filter (where v.situacao_titulo = 'ativo') as vencimento_mais_antigo,
         count(*) filter (where v.situacao_titulo = 'ativo' and v.situacao_sistema = 'quitado')     as qtd_quitado_sistema,
         count(*) filter (where v.situacao_titulo = 'ativo' and v.situacao_sistema = 'sem_vinculo') as qtd_sem_vinculo,
         coalesce(sum(v.sistema_valor_aberto) filter (where v.situacao_titulo in ('ativo', 'devolvido')), 0) as valor_aberto_sistema,
         coalesce(bool_or(v.marcado_sistema) filter (where v.situacao_titulo = 'ativo'), false) as marcado_sistema
    from public.vw_assessoria_titulos v
   group by v.carteira, v.processo, v.cnpj
),
geral as (
  select b.*,
         case when b.qtd_ativos > 0 then 'ativo'
              when b.qtd_saiu > 0 then 'saiu_do_relatorio'
              when b.qtd_devolvidos > 0 then 'devolvido'
              else 'quitado' end as situacao_geral
    from base b
)
select g.*,
       case when g.dt_cadastro_processo is null then null else public.hoje() - g.dt_cadastro_processo end as dias_na_assessoria,
       case when g.valor > 0 then round(g.repasse / g.valor, 4) end as pct_recuperado,
       e.id as etapa_id, e.nome as etapa_nome, e.cor as etapa_cor, e.acao as etapa_acao, e.ordem as etapa_ordem,
       pe.nome as proxima_etapa_nome, pe.dias_min as proxima_etapa_dias,
       case when pe.dias_min is null then null else greatest(pe.dias_min - g.maior_atraso, 0) end as dias_para_proxima_etapa,
       (select array_agg(m.id order by m.dias) from public.regua_marcos m where m.dias <= g.maior_atraso) as marcos,
       case when g.situacao_geral = 'saiu_do_relatorio' then 'saiu_do_relatorio'
            when g.situacao_geral = 'devolvido' and g.valor_aberto_sistema > 0 then 'devolvido_em_aberto'
            when g.situacao_geral = 'ativo' and g.qtd_quitado_sistema = g.qtd_ativos then 'quitado_no_sistema'
            when g.situacao_geral = 'ativo' and g.qtd_sem_vinculo = g.qtd_ativos then 'sem_vinculo'
            when g.situacao_geral = 'ativo' and not g.marcado_sistema then 'sem_marcacao'
       end as alerta
  from geral g
  left join public.regua_etapas e on g.maior_atraso between e.dias_min and coalesce(e.dias_max, 2147483647)
  left join public.regua_etapas pe on pe.ordem = e.ordem + 1;

-- Resumo para o topo da tela: ativos, histórico (recuperado), quitados, devolvidos e motivos de encerramento.
create or replace function public.fn_assessoria_resumo()
returns jsonb
language sql stable as $$
  with p as (select * from public.vw_assessoria_processos),
  ativos as (select * from p where situacao_geral = 'ativo'),
  ta as (select count(*) as processos, count(distinct cnpj) as clientes, coalesce(sum(qtd_ativos), 0) as titulos,
                coalesce(sum(valor_ativo), 0) as valor, coalesce(sum(saldo_ativo), 0) as saldo from ativos),
  hist as (select count(*) as processos, coalesce(sum(qtd_titulos), 0) as titulos, coalesce(sum(valor), 0) as valor, coalesce(sum(repasse), 0) as repasse from p),
  qt as (select count(*) as processos, coalesce(sum(valor), 0) as valor, coalesce(sum(repasse), 0) as repasse from p where situacao_geral = 'quitado'),
  dv as (select count(*) as processos, coalesce(sum(qtd_devolvidos), 0) as titulos, coalesce(sum(valor_devolvido), 0) as valor, coalesce(sum(saldo_devolvido), 0) as saldo,
                coalesce(sum(valor_aberto_sistema), 0) as aberto_sistema,
                count(*) filter (where alerta = 'devolvido_em_aberto') as com_aberto
           from p where situacao_geral = 'devolvido'),
  sa as (select count(*) as processos, coalesce(sum(valor_saiu), 0) as valor from p where situacao_geral = 'saiu_do_relatorio'),
  mot as (select coalesce(jsonb_agg(jsonb_build_object('motivo', m, 'tipo', tp, 'titulos', n, 'processos', pr, 'valor', vl, 'repasse', rp, 'saldo', sd) order by vl desc), '[]'::jsonb) as j
            from (select coalesce(motivo_devolucao, 'Sem motivo informado') as m, situacao_titulo as tp, count(*) as n, count(distinct (carteira, processo)) as pr,
                         round(sum(valor), 2) as vl, round(sum(repasse), 2) as rp, round(sum(saldo), 2) as sd
                    from public.vw_assessoria_titulos where situacao_titulo in ('recuperado', 'devolvido') group by 1, 2) q),
  sit as (select coalesce(jsonb_agg(jsonb_build_object('situacao', s, 'processos', n, 'saldo', sd) order by n desc), '[]'::jsonb) as j
            from (select coalesce(situacao_processo, 'Sem situação') as s, count(*) as n, sum(saldo_ativo) as sd from ativos group by 1) q),
  etp as (select coalesce(jsonb_agg(jsonb_build_object('etapa_id', e.id, 'etapa', e.nome, 'cor', e.cor, 'dias_min', e.dias_min, 'dias_max', e.dias_max, 'processos', coalesce(x.n, 0), 'saldo', coalesce(x.sd, 0)) order by e.ordem), '[]'::jsonb) as j
            from public.regua_etapas e
            left join (select etapa_id, count(*) as n, sum(saldo_ativo) as sd from ativos group by 1) x on x.etapa_id = e.id),
  car as (select coalesce(jsonb_agg(jsonb_build_object('carteira', carteira, 'processos', n, 'saldo', sd, 'ultimo_relatorio', ult) order by carteira), '[]'::jsonb) as j
            from (select carteira, count(*) as n, sum(saldo_ativo) as sd, max(visto_em) as ult from ativos group by 1) q),
  ser as (select coalesce(jsonb_agg(jsonb_build_object('carteira', carteira, 'data_ref', data_ref, 'processos', processos, 'valor', valor, 'repasse', repasse, 'saldo', saldo) order by data_ref, carteira), '[]'::jsonb) as j
            from public.assessoria_snapshots),
  aus as (select count(*) as n, coalesce(sum(valor), 0) as v from public.vw_assessoria_ausentes)
  select jsonb_build_object(
           'processos', ta.processos, 'clientes', ta.clientes, 'titulos', ta.titulos, 'valor', round(ta.valor, 2), 'saldo', round(ta.saldo, 2),
           'hist_processos', hist.processos, 'hist_titulos', hist.titulos, 'hist_valor', round(hist.valor, 2), 'hist_repasse', round(hist.repasse, 2),
           'pct_recuperado', case when hist.valor > 0 then round(hist.repasse / hist.valor, 4) end,
           'quitados_processos', qt.processos, 'quitados_valor', round(qt.valor, 2), 'quitados_repasse', round(qt.repasse, 2),
           'devolvidos_processos', dv.processos, 'devolvidos_titulos', dv.titulos, 'devolvidos_valor', round(dv.valor, 2), 'devolvidos_saldo', round(dv.saldo, 2),
           'devolvidos_aberto_sistema', round(dv.aberto_sistema, 2), 'devolvidos_com_aberto', dv.com_aberto,
           'saiu_processos', sa.processos, 'saiu_valor', round(sa.valor, 2),
           'por_motivo', mot.j, 'por_situacao', sit.j, 'por_etapa', etp.j, 'por_carteira', car.j, 'serie', ser.j,
           'ausentes', aus.n, 'ausentes_valor', round(aus.v, 2))
    from ta, hist, qt, dv, sa, mot, sit, etp, car, ser, aus;
$$;

revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;

notify pgrst, 'reload schema';

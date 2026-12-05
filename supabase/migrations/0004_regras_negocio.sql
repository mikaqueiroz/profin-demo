-- ProFin 0004 — Regras de negócio centralizadas (documentação, seção 7).
-- Todas as telas leem DESTAS views/funções: o cálculo existe em um único lugar.
-- Views usam security_invoker => a RLS das tabelas base vale para quem consulta.

-- "Hoje" no fuso de Brasília (o servidor roda em UTC). `profin.hoje` permite fixar a
-- data em testes: `set profin.hoje = '2026-10-08'`.
create or replace function public.hoje() returns date
language sql stable as $$
  select coalesce(nullif(current_setting('profin.hoje', true), '')::date,
                  (now() at time zone 'America/Sao_Paulo')::date)
$$;

-- ── Parâmetros vigentes ─────────────────────────────────────────────────────
create view public.vw_parametros with (security_invoker = true) as
select distinct on (chave) chave, valor, descricao, grupo, vigente_desde
  from public.parametros
 where vigente_desde <= public.hoje()
 order by chave, vigente_desde desc;

-- Linha única com os parâmetros usados pelas regras (evita subconsultas por linha).
create view public.vw_cfg with (security_invoker = true) as
select
  max(valor) filter (where chave = 'carteira_bronze_ate')        as carteira_bronze_ate,
  max(valor) filter (where chave = 'carteira_silver_ate')        as carteira_silver_ate,
  max(valor) filter (where chave = 'carteira_gold_ate')          as carteira_gold_ate,
  max(valor) filter (where chave = 'multa_pct')                  as multa_pct,
  max(valor) filter (where chave = 'juros_dia_pct')              as juros_dia_pct,
  max(valor) filter (where chave = 'custas_cartorio')            as custas_cartorio,
  max(valor) filter (where chave = 'honorarios_pct')             as honorarios_pct,
  max(valor) filter (where chave = 'faturamento_tolerancia_dias') as faturamento_tolerancia_dias,
  max(valor) filter (where chave = 'assiduidade_ciclo_ultima_nf') as assiduidade_ciclo_ultima_nf,
  max(valor) filter (where chave = 'meta_assiduidade')           as meta_assiduidade,
  max(valor) filter (where chave = 'meta_renovacao')             as meta_renovacao,
  max(valor) filter (where chave = 'renovacao_alerta_1')         as renovacao_alerta_1,
  max(valor) filter (where chave = 'renovacao_alerta_2')         as renovacao_alerta_2,
  max(valor) filter (where chave = 'meta_inadimplencia_mes')     as meta_inadimplencia_mes,
  max(valor) filter (where chave = 'meta_inadimplencia_total')   as meta_inadimplencia_total,
  max(valor) filter (where chave = 'meta_inadimplencia_30_180')  as meta_inadimplencia_30_180,
  max(valor) filter (where chave = 'sla_sem_contato_dias')       as sla_sem_contato_dias,
  max(valor) filter (where chave = 'bloqueio_min_titulos')       as bloqueio_min_titulos,
  max(valor) filter (where chave = 'score_corte_baixo')          as score_corte_baixo,
  max(valor) filter (where chave = 'score_corte_alto')           as score_corte_alto,
  max(valor) filter (where chave = 'score_atraso_alto_dias')     as score_atraso_alto_dias,
  max(valor) filter (where chave = 'score_atraso_limite_dias')   as score_atraso_limite_dias,
  max(valor) filter (where chave = 'score_prior_taxa')           as score_prior_taxa,
  max(valor) filter (where chave = 'score_prior_peso')           as score_prior_peso,
  max(valor) filter (where chave = 'score_intercepto')           as score_intercepto,
  max(valor) filter (where chave = 'score_b_taxa')               as score_b_taxa,
  max(valor) filter (where chave = 'score_mu_taxa')              as score_mu_taxa,
  max(valor) filter (where chave = 'score_sd_taxa')              as score_sd_taxa,
  max(valor) filter (where chave = 'score_b_vencidos')           as score_b_vencidos,
  max(valor) filter (where chave = 'score_mu_vencidos')          as score_mu_vencidos,
  max(valor) filter (where chave = 'score_sd_vencidos')          as score_sd_vencidos,
  max(valor) filter (where chave = 'score_b_valor')              as score_b_valor,
  max(valor) filter (where chave = 'score_mu_valor')             as score_mu_valor,
  max(valor) filter (where chave = 'score_sd_valor')             as score_sd_valor,
  max(valor) filter (where chave = 'score_b_pagas')              as score_b_pagas,
  max(valor) filter (where chave = 'score_mu_pagas')             as score_mu_pagas,
  max(valor) filter (where chave = 'score_sd_pagas')             as score_sd_pagas
from public.vw_parametros;

-- ── 7.1 Situação do título ──────────────────────────────────────────────────
create view public.vw_titulos with (security_invoker = true) as
select b.*,
       case when b.vencido then public.hoje() - b.vencimento else 0 end as dias_vencidos
  from (
    select t.id_omie, t.numero_documento, t.parcela, t.nota_fiscal, t.cnpj, t.numero_contrato,
           t.situacao, t.valor_conta, t.valor_a_receber, t.valor_recebido,
           t.emissao, t.vencimento, t.ultimo_recebimento, t.conta_corrente, t.categoria,
           -- Em aberto: "A vencer" / "Atrasado…" / "Recebido Parcialmente" com saldo a receber
           ( (lower(trim(t.situacao)) like 'a vencer%'
              or lower(trim(t.situacao)) like 'atrasad%'
              or lower(trim(t.situacao)) like 'recebido parcialmente%')
             and t.valor_a_receber > 0 )                                  as em_aberto,
           -- Vencido: em aberto, "Atrasado…" ou "Recebido Parcialmente", vencimento anterior a hoje
           ( (lower(trim(t.situacao)) like 'atrasad%'
              or lower(trim(t.situacao)) like 'recebido parcialmente%')
             and t.valor_a_receber > 0
             and t.vencimento < public.hoje() )                           as vencido,
           (lower(trim(t.situacao)) like 'cancelad%')                     as cancelado,
           (lower(trim(t.situacao)) in ('recebido', 'liquidado'))         as pago,
           (coalesce(t.conta_corrente, '') ilike 'recupera%judicial%')    as recuperacao_judicial
      from public.titulos t
  ) b;

-- ── Clientes: carteira, MRR e situação contratual ───────────────────────────
create view public.vw_clientes_resumo with (security_invoker = true) as
select r.*,
       case when r.mrr <= cfg.carteira_bronze_ate then 'Bronze'
            when r.mrr <= cfg.carteira_silver_ate then 'Silver'
            when r.mrr <= cfg.carteira_gold_ate   then 'Gold'
            else 'Diamond' end as carteira
  from (
    select c.cnpj,
           coalesce(c.nome_fantasia, c.razao_social) as nome,
           c.razao_social,
           coalesce(sum(k.valor_mensal) filter (where k.situacao <> 'Cancelado'),
                    sum(k.valor_mensal), 0) as mrr,
           case when bool_or(k.situacao = 'Ativo')    then 'Ativo'
                when bool_or(k.situacao = 'Suspenso') then 'Suspenso'
                when count(k.numero) > 0              then 'Cancelado' end as situacao_contrato,
           count(k.numero)                            as qtd_contratos,
           min(k.vigencia_inicial)                    as cliente_desde
      from public.clientes c
      left join public.contratos k on k.cnpj = c.cnpj
     group by c.cnpj, c.nome_fantasia, c.razao_social
  ) r
  cross join public.vw_cfg cfg;

-- ── 7.2 / 7.3 Carteira de inadimplência: encargos e etapa da régua ──────────
create view public.vw_carteira_vencidos with (security_invoker = true) as
select x.*,
       x.valor_a_receber + x.multa + x.juros + x.custas + x.honorarios as total_atualizado
  from (
    select v.id_omie, v.nota_fiscal, v.numero_documento, v.parcela, v.cnpj,
           coalesce(c.nome_fantasia, c.razao_social) as cliente,
           v.numero_contrato, v.emissao, v.vencimento, v.dias_vencidos,
           v.situacao, v.valor_conta, v.valor_a_receber,
           round(v.valor_a_receber * cfg.multa_pct, 2)                                  as multa,
           round(v.valor_a_receber * cfg.juros_dia_pct * v.dias_vencidos, 2)            as juros,
           case when ct.data_envio is not null then cfg.custas_cartorio else 0 end      as custas,
           case when coalesce(ct.enviado_assessoria, false)
                then round(v.valor_a_receber * cfg.honorarios_pct, 2) else 0 end        as honorarios,
           (ct.data_envio is not null)                                                  as em_cartorio,
           ct.data_envio                                                                as cartorio_data_envio,
           ct.protestado_sustado,
           coalesce(ct.enviado_assessoria, false)                                       as enviado_assessoria,
           v.recuperacao_judicial,
           e.id    as etapa_id,
           e.nome  as etapa_nome,
           e.ordem as etapa_ordem,
           case when e.id = 'cartorio' and ct.data_envio is not null
                then 'Acompanhar protesto' else e.acao end                              as acao_sugerida
      from public.vw_titulos v
      join public.clientes c on c.cnpj = v.cnpj
      left join public.cartorio ct on ct.nota_fiscal = v.nota_fiscal
      left join public.regua_etapas e
             on v.dias_vencidos between e.dias_min and coalesce(e.dias_max, 2147483647)
     cross join public.vw_cfg cfg
     where v.vencido
  ) x;

-- ── Cartório: registro de protesto + dados da nota fiscal e do cliente ──────
create view public.vw_cartorio with (security_invoker = true) as
select ct.nota_fiscal, ct.data_envio, ct.valor_protesto, ct.data_protesto, ct.aceito, ct.protestado_sustado,
       ct.status_pagamento, ct.data_pagamento, ct.enviado_assessoria, ct.carta_anuencia, ct.observacao,
       t.id_omie, t.cnpj, coalesce(c.nome_fantasia, c.razao_social) as cliente,
       t.vencimento, t.valor_conta, t.valor_a_receber, t.situacao as situacao_titulo,
       coalesce(t.dias_vencidos, 0) as dias_vencidos, coalesce(t.pago, false) as titulo_pago
  from public.cartorio ct
  left join public.vw_titulos t on t.nota_fiscal = ct.nota_fiscal
  left join public.clientes c on c.cnpj = t.cnpj;

-- ── 7.6 Score preditivo de risco (regressão logística por CNPJ) ─────────────
create view public.vw_score_calc with (security_invoker = true) as
with t as (
  select v.cnpj, v.pago, v.vencido, v.em_aberto, v.valor_a_receber, v.dias_vencidos,
         (v.pago and v.ultimo_recebimento is not null
            and (v.ultimo_recebimento - v.vencimento) > cfg.score_atraso_limite_dias) as pago_com_atraso,
         (v.em_aberto and ct.data_envio is not null)                                 as aberto_em_cartorio
    from public.vw_titulos v
    left join public.cartorio ct on ct.nota_fiscal = v.nota_fiscal
   cross join public.vw_cfg cfg
),
b as (
  select cnpj,
         count(*) filter (where pago)            as pagas,
         count(*) filter (where pago_com_atraso) as atrasadas,
         count(*) filter (where vencido)         as n_venc,
         count(*) filter (where em_aberto)       as n_aberto,
         avg(valor_a_receber) filter (where em_aberto) as valor_medio,
         max(dias_vencidos)                      as max_dias,
         bool_or(aberto_em_cartorio)             as tem_cartorio
    from t
   group by cnpj
),
elegiveis as (   -- contrato Ativo e título em aberto
  select b.*
    from b
   where b.n_aberto > 0
     and exists (select 1 from public.contratos k where k.cnpj = b.cnpj and k.situacao = 'Ativo')
),
c as (
  select e.cnpj, e.pagas, e.atrasadas, e.n_venc, e.n_aberto, e.valor_medio, e.max_dias, e.tem_cartorio,
         (e.atrasadas + cfg.score_prior_peso * cfg.score_prior_taxa) / (e.pagas + cfg.score_prior_peso) as taxa,
         least(e.n_venc, 5)                      as venc,
         ln(greatest(coalesce(e.valor_medio, 0), 1)) as val,
         ln(1 + e.pagas)                         as lpag,
         cfg.*
    from elegiveis e
   cross join public.vw_cfg cfg
),
z as (
  select c.*,
         c.score_b_taxa     * (c.taxa - c.score_mu_taxa)       / c.score_sd_taxa     as k_taxa,
         c.score_b_vencidos * (c.venc - c.score_mu_vencidos)   / c.score_sd_vencidos as k_venc,
         c.score_b_valor    * (c.val  - c.score_mu_valor)      / c.score_sd_valor    as k_valor,
         c.score_b_pagas    * (c.lpag - c.score_mu_pagas)      / c.score_sd_pagas    as k_pagas
    from c
)
select z.cnpj,
       z.pagas       as faturas_pagas,
       z.atrasadas   as faturas_atraso,
       z.taxa        as taxa_atraso,
       z.venc        as vencidos,
       z.valor_medio,
       (z.score_intercepto + z.k_taxa + z.k_venc + z.k_valor + z.k_pagas)           as z,
       round((100 / (1 + exp(-(z.score_intercepto + z.k_taxa + z.k_venc + z.k_valor + z.k_pagas))))::numeric, 2) as score,
       -- Força Alto: título já enviado a cartório OU atraso atual > 60 dias
       case when z.tem_cartorio or z.max_dias > z.score_atraso_alto_dias then 'Alto'
            when 100 / (1 + exp(-(z.score_intercepto + z.k_taxa + z.k_venc + z.k_valor + z.k_pagas))) < z.score_corte_baixo then 'Baixo'
            when 100 / (1 + exp(-(z.score_intercepto + z.k_taxa + z.k_venc + z.k_valor + z.k_pagas))) < z.score_corte_alto  then 'Médio'
            else 'Alto' end as faixa,
       case when z.tem_cartorio                          then 'Título enviado a cartório'
            when z.max_dias > z.score_atraso_alto_dias   then 'Atraso atual acima de ' || z.score_atraso_alto_dias::int || ' dias'
            when greatest(z.k_taxa, z.k_venc, z.k_valor, z.k_pagas) <= 0 then 'Bom histórico de pagamento'
            when z.k_taxa  = greatest(z.k_taxa, z.k_venc, z.k_valor, z.k_pagas) then 'Histórico de pagamentos com atraso'
            when z.k_venc  = greatest(z.k_taxa, z.k_venc, z.k_valor, z.k_pagas) then 'Títulos vencidos em aberto'
            when z.k_valor = greatest(z.k_taxa, z.k_venc, z.k_valor, z.k_pagas) then 'Valor médio em aberto elevado'
            else 'Poucas faturas pagas (histórico curto)' end as motivo
  from z;

-- ── Pipeline de cobrança: uma linha por cliente com títulos vencidos ────────
create view public.vw_pipeline_clientes with (security_invoker = true) as
with venc as (
  select cnpj,
         count(*)                               as qtd_vencidos,
         sum(valor_a_receber)                   as valor_vencido,
         sum(total_atualizado)                  as total_atualizado,
         max(dias_vencidos)                     as maior_atraso,
         min(vencimento)                        as vencimento_mais_antigo,
         count(*) filter (where em_cartorio)    as qtd_cartorio,
         count(*) filter (where enviado_assessoria) as qtd_assessoria,
         bool_or(recuperacao_judicial)          as recuperacao_judicial,
         array_agg(nota_fiscal order by vencimento) filter (where nota_fiscal is not null) as notas
    from public.vw_carteira_vencidos
   group by cnpj
),
aberto as (
  select cnpj, count(*) as qtd_abertos, sum(valor_a_receber) as valor_aberto
    from public.vw_titulos where em_aberto group by cnpj
),
inter as (
  select cnpj, max(data) as ultimo_contato, count(*) as qtd_contatos
    from public.interacoes_cobranca group by cnpj
),
base as (
  select v.cnpj, r.nome, r.razao_social, r.carteira, r.mrr, r.situacao_contrato, r.cliente_desde,
         v.qtd_vencidos, v.valor_vencido, v.total_atualizado, v.maior_atraso, v.vencimento_mais_antigo,
         v.qtd_cartorio, v.qtd_assessoria, v.recuperacao_judicial, v.notas,
         coalesce(a.qtd_abertos, 0) as qtd_abertos, coalesce(a.valor_aberto, 0) as valor_aberto,
         e.id as etapa_id, e.ordem as etapa_ordem, e.nome as etapa_nome, e.acao as acao_sugerida,
         v.maior_atraso - e.dias_min as dias_na_etapa,
         (select array_agg(m.id order by m.dias) from public.regua_marcos m where m.dias <= v.maior_atraso) as marcos,
         s.score, s.faixa as faixa_risco, s.motivo as motivo_score,
         i.ultimo_contato, coalesce(i.qtd_contatos, 0) as qtd_contatos,
         -- Se o caso foi tocado pela última vez antes do vencimento mais antigo atual,
         -- é um novo ciclo de inadimplência: o andamento anterior não vale mais.
         (cc.cnpj is not null and cc.updated_at::date >= v.vencimento_mais_antigo) as caso_valido,
         cc.status as caso_status, cc.responsavel, cc.proximo_contato, cc.promessa_data, cc.promessa_valor, cc.motivo,
         cfg.sla_sem_contato_dias, cfg.bloqueio_min_titulos
    from venc v
    join public.vw_clientes_resumo r on r.cnpj = v.cnpj
    left join aberto a on a.cnpj = v.cnpj
    left join inter  i on i.cnpj = v.cnpj
    left join public.cobranca_casos cc on cc.cnpj = v.cnpj
    left join public.vw_score_calc s on s.cnpj = v.cnpj
    left join public.regua_etapas e
           on v.maior_atraso between e.dias_min and coalesce(e.dias_max, 2147483647)
   cross join public.vw_cfg cfg
),
estado as (
  select b.*,
         case when b.caso_valido then b.caso_status else 'sem_contato' end as status_trabalho
    from base b
)
select s.cnpj, s.nome, s.razao_social, s.carteira, s.mrr, s.situacao_contrato, s.cliente_desde,
       s.qtd_vencidos, s.valor_vencido, s.total_atualizado, s.maior_atraso, s.vencimento_mais_antigo,
       s.qtd_cartorio, s.qtd_assessoria, s.recuperacao_judicial, s.notas, s.qtd_abertos, s.valor_aberto,
       s.etapa_id, s.etapa_ordem, s.etapa_nome, s.acao_sugerida, s.dias_na_etapa,
       coalesce(s.marcos, '{}') as marcos,
       s.score, s.faixa_risco, s.motivo_score,
       s.ultimo_contato, s.qtd_contatos,
       case when s.ultimo_contato is null then null else public.hoje() - s.ultimo_contato::date end as dias_sem_contato,
       s.status_trabalho,
       case when s.caso_valido then s.responsavel end        as responsavel,
       p.nome                                                as responsavel_nome,
       case when s.caso_valido then s.proximo_contato end    as proximo_contato,
       case when s.caso_valido and s.status_trabalho = 'promessa' then s.promessa_data  end as promessa_data,
       case when s.caso_valido and s.status_trabalho = 'promessa' then s.promessa_valor end as promessa_valor,
       case when s.caso_valido then s.motivo end             as motivo,
       -- Bloqueio previsto: cliente ativo com N+ títulos em aberto e 1+ vencido
       (s.situacao_contrato = 'Ativo' and s.qtd_abertos >= s.bloqueio_min_titulos) as bloqueio_previsto,
       -- Fila "Hoje": o que precisa de ação agora (nunca para Recuperação Judicial)
       case
         when s.recuperacao_judicial then null
         when s.status_trabalho = 'promessa' and s.promessa_data < public.hoje() then 'Promessa vencida'
         when s.caso_valido and s.proximo_contato <= public.hoje()                then 'Retorno agendado'
         when s.status_trabalho = 'acordo'                                         then null
         when s.ultimo_contato is null                                             then 'Sem contato registrado'
         when public.hoje() - s.ultimo_contato::date > s.sla_sem_contato_dias      then
              'Sem contato há ' || (public.hoje() - s.ultimo_contato::date) || ' dias'
       end as motivo_acao_hoje
  from estado s
  left join public.profiles p on p.id = case when s.caso_valido then s.responsavel end;

-- ── Faixas de atraso (dashboard) ────────────────────────────────────────────
create view public.vw_faixas_atraso with (security_invoker = true) as
select f.ordem, f.faixa, count(v.id_omie) as qtd_titulos, coalesce(sum(v.valor_a_receber), 0) as valor
  from (values (1, '1 a 15 dias', 1, 15), (2, '16 a 30 dias', 16, 30), (3, '31 a 60 dias', 31, 60),
               (4, '61 a 90 dias', 61, 90), (5, '91 a 180 dias', 91, 180), (6, '181 a 300 dias', 181, 300),
               (7, 'Mais de 300 dias', 301, 2147483647)) as f (ordem, faixa, de, ate)
  left join public.vw_carteira_vencidos v on v.dias_vencidos between f.de and f.ate
 group by f.ordem, f.faixa;

-- ── 7.4 Assiduidade de faturamento (contratos esperados x faturados) ────────
-- Validação interna, sem perguntar ao usuário:
--   • faturado = há NF não cancelada do contrato na janela (tolerância de dias antes do mês) — e, uma vez
--     confirmado (assiduidade_validacoes), o resultado fica TRAVADO para o mês;
--   • contratos trimestrais/semestrais/anuais só são devidos quando já passou a periodicidade desde a última NF
--     (parâmetro assiduidade_ciclo_ultima_nf; sem NF anterior vale o mês de aniversário da vigência);
--   • só é "pendente" o que realmente exige ação (esperado, sem NF, dia de faturamento já passou, sem justificativa).
create or replace function public.fn_assiduidade(p_competencia date default public.hoje())
returns table (
  numero_contrato text, cnpj text, cliente text, dia_faturamento int, valor_mensal numeric,
  periodicidade_meses int, vendedor text, status text, qtd_titulos bigint,
  ultima_emissao date, nota_fiscal text, justificativa text, excecao_id bigint,
  validado_em timestamptz, motivo_validacao text
)
language sql stable security invoker as $$
  with par as (
    select date_trunc('month', p_competencia)::date                                   as ini,
           (date_trunc('month', p_competencia) + interval '1 month - 1 day')::date    as fim,
           public.hoje()                                                              as hj,
           (select faturamento_tolerancia_dias from public.vw_cfg)::int               as tol,
           coalesce((select assiduidade_ciclo_ultima_nf from public.vw_cfg), 0)       as ciclo
  ),
  cand as (
    select k.numero,
           (select max(t.emissao) from public.titulos t
             where t.numero_contrato = k.numero and lower(trim(t.situacao)) not like 'cancelad%'
               and t.emissao < par.ini - par.tol)                                     as ultima_antes
      from par
      join public.contratos k on k.situacao = 'Ativo' and k.vigencia_inicial < par.ini
  ),
  esperados as (
    select c.numero
      from cand c
      cross join par
      join public.contratos k on k.numero = c.numero
     where k.periodicidade_meses <= 1
        or case when par.ciclo = 1 and c.ultima_antes is not null
                then ((extract(year from par.ini) * 12 + extract(month from par.ini))
                    - (extract(year from c.ultima_antes) * 12 + extract(month from c.ultima_antes)))::int >= k.periodicidade_meses
                -- mensal = todo mês; sem NF anterior, trimestral/semestral/anual = mês de aniversário da vigência inicial
                else ((extract(year from par.ini) * 12 + extract(month from par.ini))
                    - (extract(year from k.vigencia_inicial) * 12 + extract(month from k.vigencia_inicial)))::int
                     % greatest(k.periodicidade_meses, 1) = 0 end
  ),
  chaves as (
    select numero from esperados
    union
    select v.numero_contrato from public.assiduidade_validacoes v, par where v.competencia = par.ini
  )
  select k.numero, k.cnpj, coalesce(c.nome_fantasia, c.razao_social), k.dia_faturamento, k.valor_mensal,
         k.periodicidade_meses, k.vendedor,
         case when f.qtd > 0 or v.numero_contrato is not null then 'faturado'
              when x.id is not null then 'justificado'
              when par.ini > date_trunc('month', par.hj)::date then 'a_faturar'
              when par.ini = date_trunc('month', par.hj)::date and coalesce(k.dia_faturamento, 1) > extract(day from par.hj) then 'a_faturar'
              else 'pendente' end,
         coalesce(f.qtd, v.qtd_nfs::bigint, 0), coalesce(f.ultima_emissao, v.ultima_emissao), coalesce(f.nota_fiscal, v.nota_fiscal),
         x.justificativa, x.id, v.validado_em, v.motivo
    from par
    join chaves ch on true
    join public.contratos k on k.numero = ch.numero
    join public.clientes c on c.cnpj = k.cnpj
    left join lateral (
      select count(*) as qtd, max(t.emissao) as ultima_emissao,
             (array_agg(t.nota_fiscal order by t.emissao desc))[1] as nota_fiscal
        from public.titulos t
       where t.numero_contrato = k.numero
         and lower(trim(t.situacao)) not like 'cancelad%'
         and t.emissao between par.ini - par.tol and par.fim
    ) f on true
    left join public.assiduidade_validacoes v on v.numero_contrato = k.numero and v.competencia = par.ini
    left join public.excecoes_faturamento x
      on x.numero_contrato = k.numero and x.competencia = par.ini and x.tipo = 'FATURAMENTO'
$$;

-- Inconsistências para CONFERIR (informativas; não bloqueiam nada). Cada uma, depois de marcada como "ciente",
-- não volta a aparecer nas próximas importações.
create or replace function public.fn_assiduidade_ocorrencias(p_competencia date default public.hoje())
returns table (
  tipo text, referencia text, descricao text, cliente text, numero_contrato text, nota_fiscal text,
  valor numeric, ciente boolean, ciente_em timestamptz, nota_ciente text
)
language sql stable security invoker as $$
  with par as (
    select date_trunc('month', p_competencia)::date as ini,
           (date_trunc('month', p_competencia) + interval '1 month - 1 day')::date as fim
  ),
  nfs as (
    select t.numero_contrato as ctr, coalesce(t.nota_fiscal, t.id_omie) as nf, t.valor_conta, t.cnpj,
           k.numero as k_numero, k.situacao as k_situacao
      from par
      join public.titulos t on t.emissao between par.ini and par.fim and lower(trim(t.situacao)) not like 'cancelad%'
      left join public.contratos k on k.numero = t.numero_contrato
  ),
  oc as (
    select 'nf_contrato_inexistente'::text as tipo, n.nf as referencia,
           'NF emitida para o contrato ' || n.ctr || ', que não existe na base de contratos' as descricao,
           n.cnpj, n.ctr, n.nf, n.valor_conta as valor
      from nfs n where coalesce(trim(n.ctr), '') <> '' and n.k_numero is null
    union all
    select 'nf_contrato_inativo', n.nf,
           'NF emitida em contrato ' || lower(n.k_situacao) || ' (' || n.ctr || ')',
           n.cnpj, n.ctr, n.nf, n.valor_conta
      from nfs n where n.k_situacao in ('Suspenso', 'Cancelado')
    union all
    select 'nf_sem_contrato', n.nf, 'NF sem contrato de venda vinculado', n.cnpj, null, n.nf, n.valor_conta
      from nfs n where coalesce(trim(n.ctr), '') = ''
    union all
    select 'multiplas_nfs', g.ctr,
           g.qtd || ' NFs emitidas no mês para o mesmo contrato (' || array_to_string(g.nfs, ', ') || ')',
           g.cnpj, g.ctr, null, g.total
      from (select n.ctr, min(n.cnpj) as cnpj, count(distinct n.nf) as qtd, array_agg(distinct n.nf) as nfs, sum(n.valor_conta) as total
              from nfs n
              join public.contratos k on k.numero = n.ctr and k.periodicidade_meses = 1
             where coalesce(trim(n.ctr), '') <> ''
             group by n.ctr having count(distinct n.nf) > 1) g
  )
  select o.tipo, o.referencia, o.descricao, coalesce(c.nome_fantasia, c.razao_social, o.cnpj), o.ctr, o.nf, o.valor,
         (ci.competencia is not null), ci.ciente_em, ci.nota
    from oc o
    cross join par
    left join public.clientes c on c.cnpj = o.cnpj
    left join public.assiduidade_ciente ci on ci.competencia = par.ini and ci.tipo = o.tipo and ci.referencia = o.referencia
   order by (ci.competencia is not null), o.tipo, o.referencia
$$;

-- ── 7.5 Renovações ──────────────────────────────────────────────────────────
create view public.vw_renovacoes with (security_invoker = true) as
select k.numero as numero_contrato, k.cnpj, coalesce(c.nome_fantasia, c.razao_social) as cliente,
       k.situacao, k.vigencia_inicial, k.vigencia_final, k.valor_mensal, k.vendedor,
       case when k.vigencia_final >= public.hoje() then 'renovado' else 'em_atraso' end as status,
       k.vigencia_final - public.hoje() as dias_para_vencer,
       case when k.vigencia_final < public.hoje() then 'vencida'
            when k.vigencia_final - public.hoje() <= cfg.renovacao_alerta_1 then 'vence_30'
            when k.vigencia_final - public.hoje() <= cfg.renovacao_alerta_2 then 'vence_60' end as alerta,
       x.justificativa
  from public.contratos k
  join public.clientes c on c.cnpj = k.cnpj
 cross join public.vw_cfg cfg
  left join lateral (
    select e.justificativa from public.excecoes_faturamento e
     where e.numero_contrato = k.numero and e.tipo = 'RENOVACAO'
     order by e.competencia desc limit 1
  ) x on true
 where k.situacao = 'Ativo' and k.vigencia_final is not null;

-- ── Indicadores do dashboard (uma linha) ────────────────────────────────────
create view public.vw_kpis_dashboard with (security_invoker = true) as
with v as (
  select * from public.vw_carteira_vencidos
),
fat as (
  select coalesce(sum(t.valor_conta), 0) as faturamento_12m
    from public.titulos t
   where lower(trim(t.situacao)) not like 'cancelad%'
     and t.emissao > public.hoje() - interval '12 months' and t.emissao <= public.hoje()
),
ass as (
  select count(*) filter (where status = 'faturado')    as faturados,
         count(*) filter (where status = 'pendente')    as pendentes,
         count(*) filter (where status = 'a_faturar')   as a_faturar,
         count(*) filter (where status = 'justificado') as justificados,
         count(*)                                       as esperados
    from public.fn_assiduidade(public.hoje())
),
ren as (
  select count(*) filter (where status = 'renovado')  as vigentes,
         count(*) filter (where status = 'em_atraso') as vencidas,
         count(*) filter (where alerta = 'vence_30')  as vence_30,
         count(*) filter (where alerta = 'vence_60')  as vence_60
    from public.vw_renovacoes
),
cli as (
  select count(*) filter (where situacao_contrato = 'Ativo')    as clientes_ativos,
         count(*) filter (where situacao_contrato = 'Suspenso') as clientes_suspensos
    from public.vw_clientes_resumo
)
select
  (select coalesce(sum(valor_a_receber), 0) from public.vw_titulos where em_aberto)          as em_aberto_total,
  coalesce((select sum(valor_a_receber) from v), 0)                                          as inadimplencia_total,
  coalesce((select sum(total_atualizado) from v), 0)                                         as total_atualizado,
  (select count(*) from v)                                                                   as qtd_titulos_vencidos,
  (select count(distinct cnpj) from v)                                                       as qtd_clientes_inadimplentes,
  coalesce((select sum(valor_a_receber) from v
             where date_trunc('month', vencimento) = date_trunc('month', public.hoje())), 0) as inadimplencia_mes,
  coalesce((select sum(valor_a_receber) from v where dias_vencidos between 30 and 180), 0)   as inadimplencia_30_180,
  (select count(*) from v where em_cartorio)                                                 as titulos_em_cartorio,
  (select count(*) from v where recuperacao_judicial)                                        as titulos_rj,
  fat.faturamento_12m,
  coalesce((select sum(valor_a_receber) from v), 0) / nullif(fat.faturamento_12m, 0)         as taxa_inadimplencia,
  cli.clientes_ativos, cli.clientes_suspensos,
  ass.esperados as assiduidade_esperados, ass.faturados as assiduidade_faturados,
  ass.pendentes as assiduidade_pendentes, ass.a_faturar as assiduidade_a_faturar,
  ass.justificados as assiduidade_justificados,
  ass.faturados::numeric / nullif(ass.faturados + ass.pendentes, 0)                          as assiduidade_pct,
  ren.vigentes as renovacao_vigentes, ren.vencidas as renovacao_vencidas,
  ren.vence_30 as renovacao_vence_30, ren.vence_60 as renovacao_vence_60,
  ren.vigentes::numeric / nullif(ren.vigentes + ren.vencidas, 0)                             as renovacao_pct,
  cfg.meta_inadimplencia_mes, cfg.meta_inadimplencia_total, cfg.meta_inadimplencia_30_180,
  cfg.meta_assiduidade, cfg.meta_renovacao,
  public.hoje() as data_referencia
from fat, ass, ren, cli, public.vw_cfg cfg;

-- ProFin — atualização 0012 (Perdas e PDD, previsão de fechamento do mês). Para bancos que JÁ rodaram 0011.
-- Rode uma vez no SQL Editor, ANTES de publicar o site novo. Cria a tabela de perdas, as visões/funções de PDD e a previsão do mês.

-- ProFin 0012 — Perdas e PDD (provisão para devedores duvidosos).
--
-- Perda: título reconhecido como perda (baixa contábil). Vem da planilha "Gestão de Perdas e PDD" (aba PERDAS - Total),
--        da marcação no Cartório ou da conta corrente "Inadimplência - Perdas" do Omie.
-- PDD:   título entra na provisão quando completa N dias de vencido (marco `pdd` da régua, 180). Por mês:
--          nova provisão  = títulos que completaram 180 dias naquele mês (a lista de cada aba "PDD - MM.AAAA")
--          baixas         = o que, já provisionado, foi PAGO ou RECONHECIDO COMO PERDA no mês ("SUBTRAIR PDD pago ou reconhecido perda")
--          resultado      = nova provisão − baixas (negativo = reversão)
--          saldo          = saldo inicial (parâmetro) + resultados acumulados

insert into public.parametros (chave, valor, descricao, grupo, vigente_desde) values
  ('pdd_saldo_inicial', 52062.09, 'PDD: saldo contábil de partida (R$), conforme a aba PDD - 12.2025', 'pdd', date '2000-01-01'),
  ('pdd_saldo_mes',     202512,   'PDD: mês (AAAAMM) a que se refere o saldo de partida; o cálculo mensal começa no mês seguinte', 'pdd', date '2000-01-01')
  , ('previsao_meses_base', 3, 'Previsão do mês: quantos meses fechados entram na média (taxa de atraso e recuperação)', 'previsao', date '2000-01-01')
on conflict do nothing;

-- ── Perdas reconhecidas (importadas da planilha) ────────────────────────────
create table public.perdas (
  nota_fiscal text primary key,
  cliente     text,
  valor       numeric(14, 2) not null default 0,
  mes_baixa   date check (mes_baixa is null or mes_baixa = date_trunc('month', mes_baixa)::date),   -- mês da baixa contábil
  origem      text not null default 'planilha',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  updated_by  uuid
);
create trigger trg_perdas_upd before insert or update on public.perdas for each row execute function public.set_updated();
create trigger trg_audit_perdas after insert or update or delete on public.perdas for each row execute function public.audit_trigger('nota_fiscal');

alter table public.perdas enable row level security;
create policy perdas_select on public.perdas for select to authenticated using ((select public.is_member()));
create policy perdas_insert on public.perdas for insert to authenticated with check ((select public.has_role('admin', 'analista')));
create policy perdas_update on public.perdas for update to authenticated using ((select public.has_role('admin', 'analista'))) with check ((select public.has_role('admin', 'analista')));
create policy perdas_delete on public.perdas for delete to authenticated using ((select public.has_role('admin', 'analista')));

-- Todas as perdas, de qualquer fonte, uma linha por nota (planilha > cartório > Omie).
create view public.vw_perdas with (security_invoker = true) as
with fonte as (
  select p.nota_fiscal, p.cliente as cliente_origem, p.valor, p.mes_baixa, 'planilha'::text as origem from public.perdas p
  union all
  select ct.nota_fiscal, ct.cliente_origem, ct.perda_valor, ct.perda_mes, 'cartorio'::text
    from public.cartorio ct
   where ct.perda and not exists (select 1 from public.perdas p where p.nota_fiscal = ct.nota_fiscal)
  union all
  select t.nota_fiscal, null, t.valor_conta, date_trunc('month', t.ultimo_recebimento)::date, 'omie'::text
    from public.vw_titulos t
   where coalesce(t.conta_corrente, '') ilike '%perda%' and t.nota_fiscal is not null
     and not exists (select 1 from public.perdas p where p.nota_fiscal = t.nota_fiscal)
     and not exists (select 1 from public.cartorio ct where ct.nota_fiscal = t.nota_fiscal and ct.perda)
)
select f.nota_fiscal,
       coalesce(c.nome_fantasia, c.razao_social, f.cliente_origem, ct.cliente_origem) as cliente,
       t.cnpj,
       coalesce(t.numero_contrato, ct.contrato_origem)                               as numero_contrato,
       coalesce(t.vencimento, ct.vencimento_origem)                                  as vencimento,
       round(coalesce(nullif(f.valor, 0), t.valor_conta, ct.valor_origem, 0), 2)     as valor,
       f.mes_baixa, f.origem,
       (ct.nota_fiscal is not null)                                                  as no_cartorio,
       coalesce(ct.carta_anuencia, false)                                            as carta_anuencia,
       ct.protestado_sustado,
       coalesce(ct.enviado_assessoria, false)                                        as enviado_assessoria
  from fonte f
  left join lateral (select v.cnpj, v.numero_contrato, v.vencimento, v.valor_conta
                       from public.vw_titulos v where v.nota_fiscal = f.nota_fiscal order by v.vencimento limit 1) t on true
  left join public.clientes c on c.cnpj = t.cnpj
  left join public.cartorio ct on ct.nota_fiscal = f.nota_fiscal;

-- Perdas por mês de baixa contábil (mes nulo = sem mês informado)
create view public.vw_perdas_mes with (security_invoker = true) as
select mes_baixa as mes, count(*)::int as qtd, coalesce(sum(valor), 0) as valor
  from public.vw_perdas group by mes_baixa;

-- ── Cartório passa a considerar também a tabela de perdas ───────────────────
-- (mesmas colunas e ordem da 0011; só muda de onde vem "perda")
create or replace view public.vw_cartorio with (security_invoker = true) as
select x.nota_fiscal, x.data_envio, x.valor_protesto, x.data_protesto, x.aceito, x.protestado_sustado,
       x.status_pagamento, x.data_pagamento, x.enviado_assessoria, x.carta_anuencia, x.observacao,
       x.id_omie, x.cnpj, x.cliente, x.vencimento, x.valor_conta, x.valor_a_receber, x.situacao_titulo, x.dias_vencidos,
       (x.quitado and not x.lancado_perda)                         as titulo_pago,
       x.numero_contrato, x.titulo_encontrado,
       x.lancado_perda,
       x.perda_mes,
       case when x.lancado_perda then coalesce(nullif(x.perda_valor, 0), x.valor_conta) end as perda_valor,
       case when x.lancado_perda                              then 'perda'
            when x.s like '%cancelad%'                        then 'cancelado'
            when x.quitado                                    then 'pago'
            when x.s like 'recebido parcialmente%'            then 'parcial'
            when x.s like 'atrasad%'                          then 'atrasado'
            when x.s like 'a vencer%'                         then 'a_vencer'
            else 'outro' end                                   as situacao_grupo,
       case when x.carta_anuencia                             then 'emitida'
            when x.protestado_sustado = 'sustado'             then 'sustado'
            when x.lancado_perda                              then 'perda'
            when x.quitado and x.protestado_sustado = 'protestado' then 'pendente'
            else 'sem_carta' end                               as carta_situacao,
       case when x.lancado_perda or x.protestado_sustado = 'sustado' then null
            when x.quitado and x.protestado_sustado = 'protestado' and not x.carta_anuencia then 'emitir_carta'
            when x.quitado and x.protestado_sustado = 'protestado' and x.carta_anuencia     then 'verificar_sustacao'
            when x.quitado and x.protestado_sustado is null                                 then 'confirmar_cancelamento'
       end                                                         as acao,
       x.perda_registrada                                          as perda
  from (
    select ct.nota_fiscal, ct.data_envio, ct.valor_protesto, ct.data_protesto, ct.aceito, ct.protestado_sustado,
           ct.status_pagamento, ct.data_pagamento, ct.enviado_assessoria, ct.carta_anuencia, ct.observacao,
           t.id_omie, t.cnpj,
           coalesce(c.nome_fantasia, c.razao_social, ct.cliente_origem)             as cliente,
           coalesce(t.vencimento, ct.vencimento_origem)                             as vencimento,
           coalesce(t.valor_conta, ct.valor_origem)                                 as valor_conta,
           t.valor_a_receber,
           coalesce(t.situacao, ct.status_pagamento)                                as situacao_titulo,
           coalesce(t.dias_vencidos, 0)                                             as dias_vencidos,
           coalesce(t.numero_contrato, ct.contrato_origem)                          as numero_contrato,
           (t.id_omie is not null)                                                  as titulo_encontrado,
           coalesce(t.pago, lower(trim(ct.status_pagamento)) = 'recebido', false)   as quitado,
           (ct.perda or pl.nota_fiscal is not null or coalesce(t.conta_corrente, '') ilike '%perda%') as lancado_perda,
           ct.perda as perda_registrada,
           coalesce(pl.mes_baixa, ct.perda_mes)                                     as perda_mes,
           coalesce(pl.valor, ct.perda_valor)                                       as perda_valor,
           lower(trim(coalesce(t.situacao, ct.status_pagamento, '')))               as s
      from public.cartorio ct
      left join public.vw_titulos t on t.nota_fiscal = ct.nota_fiscal
      left join public.clientes c on c.cnpj = t.cnpj
      left join public.perdas pl on pl.nota_fiscal = ct.nota_fiscal
  ) x;

-- ── PDD ─────────────────────────────────────────────────────────────────────
-- Um registro por título: quando completa (ou completou) os dias da PDD e qual o valor-base provisionado.
-- Base = valor da conta, descontado o que já tinha sido recebido ANTES de completar os dias.
create view public.vw_pdd_titulos with (security_invoker = true) as
with cfg as (select (select dias from public.regua_marcos where id = 'pdd') as d),
perda as (select nota_fiscal, sum(valor) as valor, max(mes_baixa) as mes from public.vw_perdas group by nota_fiscal)
select b.*,
       case when b.perda_mes is not null or b.perda_valor is not null then 'perda'
            when b.pago                                                  then 'pago'
            when b.valor_recebido > 0                                    then 'parcial'
            else 'aberto' end                                             as situacao_pdd,
       date_trunc('month', b.cruza)::date                                 as mes_entrada,
       public.hoje() - b.vencimento                                       as dias_hoje
  from (
    select v.id_omie, v.nota_fiscal, v.cnpj,
           coalesce(c.nome_fantasia, c.razao_social)                      as cliente,
           v.numero_contrato, v.vencimento, (v.vencimento + cfg.d)        as cruza,
           round(case when v.ultimo_recebimento is not null and v.ultimo_recebimento <= v.vencimento + cfg.d
                      then v.valor_conta - coalesce(v.valor_recebido, 0) else v.valor_conta end, 2) as base,
           v.valor_conta, v.valor_a_receber, coalesce(v.valor_recebido, 0) as valor_recebido, v.ultimo_recebimento, v.pago,
           p.valor as perda_valor, p.mes as perda_mes,
           v.recuperacao_judicial,
           exists (select 1 from public.cartorio ct where ct.nota_fiscal = v.nota_fiscal and ct.data_envio is not null) as em_cartorio
      from public.vw_titulos v
      cross join cfg
      join public.clientes c on c.cnpj = v.cnpj
      left join perda p on p.nota_fiscal = v.nota_fiscal
     where not v.cancelado
  ) b
 where b.base > 0.005;

-- Movimento mensal da PDD, do mês seguinte ao saldo de partida até p_ate.
-- "Pago" é só título quitado: recebimento PARCIAL nunca conta como pago (coluna própria; reduz o saldo, mas não baixa o título).
create or replace function public.fn_pdd_mensal(p_ate date default public.hoje())
returns table (mes date, qtd_nova int, nova numeric, baixa_pago numeric, baixa_parcial numeric, baixa_perda numeric, resultado numeric, saldo numeric)
language sql stable as $$
  with cfg as (
    select public.param('pdd_saldo_inicial') as s0,
           to_date(public.param('pdd_saldo_mes')::int::text || '01', 'YYYYMMDD') as m0
  ),
  nova as (
    select t.mes_entrada as mes, count(*)::int as qtd, sum(t.base) as v
      from public.vw_pdd_titulos t
     where not (t.perda_mes is not null and t.perda_mes < t.mes_entrada)      -- perdido antes de completar os dias: nunca provisionou
     group by t.mes_entrada
  ),
  pago as (
    select date_trunc('month', t.ultimo_recebimento)::date as mes, sum(t.valor_recebido) as v
      from public.vw_pdd_titulos t
     where t.situacao_pdd = 'pago' and t.valor_recebido > 0 and t.ultimo_recebimento > t.cruza
     group by 1
  ),
  parcial as (
    select date_trunc('month', t.ultimo_recebimento)::date as mes, sum(t.valor_recebido) as v
      from public.vw_pdd_titulos t
     where t.situacao_pdd = 'parcial' and t.valor_recebido > 0 and t.ultimo_recebimento > t.cruza
     group by 1
  ),
  cruz as (select distinct on (nota_fiscal) nota_fiscal, cruza from public.vw_pdd_titulos order by nota_fiscal, cruza),
  perda as (
    select p.mes_baixa as mes, sum(p.valor) as v
      from public.vw_perdas p
      left join cruz c on c.nota_fiscal = p.nota_fiscal
     where p.mes_baixa is not null and (c.cruza is null or c.cruza < (p.mes_baixa + interval '1 month')::date)
     group by p.mes_baixa
  ),
  meses as (
    select g::date as mes from cfg, generate_series((cfg.m0 + interval '1 month'), date_trunc('month', p_ate::timestamp), interval '1 month') g
  ),
  mov as (
    select m.mes, coalesce(n.qtd, 0) as qtd, round(coalesce(n.v, 0), 2) as nova, round(coalesce(pg.v, 0), 2) as pago,
           round(coalesce(pc.v, 0), 2) as parcial, round(coalesce(pe.v, 0), 2) as perda
      from meses m
      left join nova n on n.mes = m.mes
      left join pago pg on pg.mes = m.mes
      left join parcial pc on pc.mes = m.mes
      left join perda pe on pe.mes = m.mes
  )
  select mov.mes, mov.qtd, mov.nova, mov.pago, mov.parcial, mov.perda,
         mov.nova - mov.pago - mov.parcial - mov.perda,
         (select s0 from cfg) + sum(mov.nova - mov.pago - mov.parcial - mov.perda) over (order by mov.mes)
    from mov
   order by mov.mes
$$;

-- Lista de títulos que entram na PDD em um mês (cada aba "PDD - MM.AAAA"); aceita meses futuros (o que está por vir).
create or replace function public.fn_pdd_titulos(p_mes date)
returns table (nota_fiscal text, cnpj text, cliente text, numero_contrato text, vencimento date, cruza date, base numeric,
               valor_a_receber numeric, dias_hoje int, situacao_pdd text, ultimo_recebimento date, perda_mes date,
               recuperacao_judicial boolean, em_cartorio boolean)
language sql stable as $$
  select t.nota_fiscal, t.cnpj, t.cliente, t.numero_contrato, t.vencimento, t.cruza, t.base, t.valor_a_receber, t.dias_hoje,
         t.situacao_pdd, t.ultimo_recebimento, t.perda_mes, t.recuperacao_judicial, t.em_cartorio
    from public.vw_pdd_titulos t
   where t.mes_entrada = date_trunc('month', p_mes)::date
   order by t.cruza, t.cliente
$$;

-- Fotografia de hoje: exposição na carteira e o que está por entrar.
create view public.vw_pdd_resumo with (security_invoker = true) as
select (select count(*)::int from public.vw_carteira_vencidos v where v.dias_vencidos >= (select dias from public.regua_marcos where id = 'pdd')) as qtd_180,
       (select coalesce(sum(v.valor_a_receber), 0) from public.vw_carteira_vencidos v where v.dias_vencidos >= (select dias from public.regua_marcos where id = 'pdd')) as valor_180,
       (select count(*)::int from public.vw_pdd_titulos t where t.situacao_pdd in ('aberto', 'parcial') and t.cruza > public.hoje() and t.cruza <= public.hoje() + 30) as qtd_entram_30,
       (select coalesce(sum(t.base), 0) from public.vw_pdd_titulos t where t.situacao_pdd in ('aberto', 'parcial') and t.cruza > public.hoje() and t.cruza <= public.hoje() + 30) as valor_entram_30,
       (select dias from public.regua_marcos where id = 'pdd') as dias_pdd;

revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;

-- ── Previsão de fechamento do mês × metas de inadimplência ──────────────────
-- Projeta onde cada indicador deve terminar o mês, a partir de como os últimos meses fechados se comportaram:
--   entrantes   = títulos a vencer até o penúltimo dia do mês (viram vencidos no fechamento se não forem pagos)
--   taxa        = parcela do valor que venceu no mês e continuava em aberto no último dia (média dos meses-base; mín./máx. nos cenários)
--   recuperação = valor que, já vencido antes do mês, foi pago no mês (por dia; média dos meses-base)
--   mês         = vencido do mês hoje + taxa × entrantes
--   total       = vencido hoje + taxa × entrantes − recuperação restante
--   30-180      = vencido hoje que estará com 30 a 180 dias no fechamento, descontada a recuperação proporcional
-- Recebimento parcial NÃO é pago: o saldo continua vencido.
create or replace function public.fn_previsao_mes(p_hoje date default public.hoje())
returns table (indicador text, atual numeric, projecao numeric, otimista numeric, pessimista numeric, meta numeric,
               dias_restantes int, base_meses int, taxa_atraso numeric, recuperacao_dia numeric, entrantes numeric)
language sql stable as $$
  with p as (
    select p_hoje as h, date_trunc('month', p_hoje)::date as m0,
           (date_trunc('month', p_hoje) + interval '1 month - 1 day')::date as fim
  ),
  base as (
    select (m0 - (g || ' months')::interval)::date as mi
      from p, generate_series(1, greatest(1, public.param('previsao_meses_base')::int)) g
  ),
  hist as (
    select b.mi,
           extract(day from (b.mi + interval '1 month - 1 day'))::int as dias,
           coalesce(sum(t.valor_conta) filter (where t.vencimento between b.mi and (b.mi + interval '1 month - 1 day')::date), 0) as devido,
           coalesce(sum(case when t.pago and t.ultimo_recebimento <= (b.mi + interval '1 month - 1 day')::date then 0
                             when t.pago then t.valor_conta else t.valor_a_receber end)
                    filter (where t.vencimento between b.mi and (b.mi + interval '1 month - 1 day')::date), 0) as aberto_fim,
           coalesce(sum(t.valor_conta) filter (where t.pago and t.vencimento < b.mi
                    and t.ultimo_recebimento between b.mi and (b.mi + interval '1 month - 1 day')::date), 0) as recuperado
      from base b
      left join public.vw_titulos t on not t.cancelado
     group by b.mi
  ),
  taxas as (
    select count(*)::int as n,
           coalesce(avg(aberto_fim / devido), 0) as t_med, coalesce(min(aberto_fim / devido), 0) as t_min, coalesce(max(aberto_fim / devido), 0) as t_max,
           coalesce(avg(recuperado / dias), 0) as r_med, coalesce(min(recuperado / dias), 0) as r_min, coalesce(max(recuperado / dias), 0) as r_max
      from hist where devido > 0
  ),
  cur as (
    select coalesce(sum(v.valor_a_receber) filter (where date_trunc('month', v.vencimento) = (select m0 from p)), 0) as mes,
           coalesce(sum(v.valor_a_receber), 0) as total,
           coalesce(sum(v.valor_a_receber) filter (where v.dias_vencidos between 30 and 180), 0) as f30,
           coalesce(sum(v.valor_a_receber) filter (where v.dias_vencidos + ((select fim from p) - (select h from p)) between 30 and 180), 0) as f30_fim
      from public.vw_carteira_vencidos v
  ),
  ent as (
    select coalesce(sum(t.valor_a_receber), 0) as v
      from public.vw_titulos t, p
     where t.em_aberto and not t.vencido and t.vencimento >= p.h and t.vencimento < p.fim
  ),
  cfg as (select * from public.vw_cfg),
  x as (
    select p.fim - p.h as dr, taxas.*, cur.*, ent.v as entrantes, cfg.meta_inadimplencia_mes, cfg.meta_inadimplencia_total, cfg.meta_inadimplencia_30_180
      from p, taxas, cur, ent, cfg
  )
  select i.indicador, i.atual, i.proj, i.otim, i.pess, i.meta, x.dr, x.n, x.t_med, x.r_med, x.entrantes
    from x
    cross join lateral (values
      ('mes',
        x.mes,
        x.mes + x.t_med * x.entrantes,
        x.mes + x.t_min * x.entrantes,
        x.mes + x.t_max * x.entrantes,
        x.meta_inadimplencia_mes),
      ('total',
        x.total,
        x.total + x.t_med * x.entrantes - least(x.total, x.r_med * x.dr),
        x.total + x.t_min * x.entrantes - least(x.total, x.r_max * x.dr),
        x.total + x.t_max * x.entrantes - least(x.total, x.r_min * x.dr),
        x.meta_inadimplencia_total),
      ('30_180',
        x.f30,
        x.f30_fim * (1 - case when x.total > 0 then least(1, x.r_med * x.dr / x.total) else 0 end),
        x.f30_fim * (1 - case when x.total > 0 then least(1, x.r_max * x.dr / x.total) else 0 end),
        x.f30_fim * (1 - case when x.total > 0 then least(1, x.r_min * x.dr / x.total) else 0 end),
        x.meta_inadimplencia_30_180)
    ) as i(indicador, atual, proj, otim, pess, meta)
$$;

-- funções criadas depois do primeiro bloco de privilégios
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;

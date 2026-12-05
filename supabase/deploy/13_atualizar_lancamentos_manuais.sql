-- ProFin — atualização 0013 (lançamentos manuais de perdas e PDD, por competência). Para bancos que JÁ rodaram 0012.
-- Rode uma vez no SQL Editor, ANTES de publicar o site novo. Cria as tabelas de lançamentos e recria a função de PDD mensal.

-- ProFin 0013 — Lançamentos MANUAIS de perdas e de PDD, por competência (mês).
--
-- Servem para o que não vem dos títulos nem da planilha: perda reconhecida sem nota individual, provisão ou baixa de PDD
-- contabilizada à mão, e ajustes (positivos ou negativos) do saldo. São somados ao que o sistema calcula e ficam na trilha de auditoria.
--   perdas_manuais   → entram em vw_perdas (origem "manual") e, por isso, abatem a PDD do mês e aparecem na tela de Perdas
--   pdd_lancamentos  → provisão (soma à nova provisão), baixa paga (soma ao "pago") e ajuste (+/−, coluna própria)

create table public.perdas_manuais (
  id          bigint generated always as identity primary key,
  mes_baixa   date not null check (mes_baixa = date_trunc('month', mes_baixa)::date),
  valor       numeric(14, 2) not null check (valor > 0),
  descricao   text not null check (length(trim(descricao)) >= 3),
  nota_fiscal text,
  cliente     text,
  criado_por  uuid default auth.uid() references public.profiles (id),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  updated_by  uuid
);
create index ix_perdas_manuais_mes on public.perdas_manuais (mes_baixa);

create table public.pdd_lancamentos (
  id         bigint generated always as identity primary key,
  mes        date not null check (mes = date_trunc('month', mes)::date),
  tipo       text not null check (tipo in ('provisao', 'baixa_pago', 'ajuste')),
  valor      numeric(14, 2) not null check (valor <> 0 and (tipo = 'ajuste' or valor > 0)),   -- só o ajuste pode ser negativo
  descricao  text not null check (length(trim(descricao)) >= 3),
  criado_por uuid default auth.uid() references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid
);
create index ix_pdd_lanc_mes on public.pdd_lancamentos (mes);

do $$
declare t text;
begin
  foreach t in array array['perdas_manuais', 'pdd_lancamentos'] loop
    execute format('create trigger trg_%1$s_upd before insert or update on public.%1$I for each row execute function public.set_updated()', t);
    execute format('create trigger trg_audit_%1$s after insert or update or delete on public.%1$I for each row execute function public.audit_trigger(''id'')', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select public.is_member()))', t || '_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check ((select public.has_role(''admin'', ''analista'')))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select public.has_role(''admin'', ''analista''))) with check ((select public.has_role(''admin'', ''analista'')))', t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using ((select public.has_role(''admin'', ''analista'')))', t || '_delete', t);
  end loop;
end $$;

-- Perdas: acrescenta a fonte "manual" (colunas novas no fim da visão).
create or replace view public.vw_perdas with (security_invoker = true) as
with fonte as (
  select p.nota_fiscal, p.cliente as cliente_origem, p.valor, p.mes_baixa, 'planilha'::text as origem, null::bigint as lancamento_id, null::text as descricao from public.perdas p
  union all
  select ct.nota_fiscal, ct.cliente_origem, ct.perda_valor, ct.perda_mes, 'cartorio'::text, null::bigint, null::text
    from public.cartorio ct
   where ct.perda and not exists (select 1 from public.perdas p where p.nota_fiscal = ct.nota_fiscal)
  union all
  select t.nota_fiscal, null, t.valor_conta, date_trunc('month', t.ultimo_recebimento)::date, 'omie'::text, null::bigint, null::text
    from public.vw_titulos t
   where coalesce(t.conta_corrente, '') ilike '%perda%' and t.nota_fiscal is not null
     and not exists (select 1 from public.perdas p where p.nota_fiscal = t.nota_fiscal)
     and not exists (select 1 from public.cartorio ct where ct.nota_fiscal = t.nota_fiscal and ct.perda)
  union all
  select m.nota_fiscal, m.cliente, m.valor, m.mes_baixa, 'manual'::text, m.id, m.descricao from public.perdas_manuais m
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
       coalesce(ct.enviado_assessoria, false)                                        as enviado_assessoria,
       f.lancamento_id, f.descricao
  from fonte f
  left join lateral (select v.cnpj, v.numero_contrato, v.vencimento, v.valor_conta
                       from public.vw_titulos v where v.nota_fiscal = f.nota_fiscal order by v.vencimento limit 1) t on true
  left join public.clientes c on c.cnpj = t.cnpj
  left join public.cartorio ct on ct.nota_fiscal = f.nota_fiscal;

-- PDD mensal: agora com os lançamentos manuais (provisão e baixa paga entram nas colunas próprias; o ajuste tem coluna sua).
-- O retorno muda de forma, então a função é recriada.
drop function if exists public.fn_pdd_mensal(date);
create function public.fn_pdd_mensal(p_ate date default public.hoje())
returns table (mes date, qtd_nova int, nova numeric, baixa_pago numeric, baixa_parcial numeric, baixa_perda numeric, ajuste numeric,
               resultado numeric, saldo numeric, qtd_manual int)
language sql stable as $$
  with cfg as (
    select public.param('pdd_saldo_inicial') as s0,
           to_date(public.param('pdd_saldo_mes')::int::text || '01', 'YYYYMMDD') as m0
  ),
  nova as (
    select t.mes_entrada as mes, count(*)::int as qtd, sum(t.base) as v
      from public.vw_pdd_titulos t
     where not (t.perda_mes is not null and t.perda_mes < t.mes_entrada)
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
  manual as (
    select l.mes,
           sum(l.valor) filter (where l.tipo = 'provisao')   as provisao,
           sum(l.valor) filter (where l.tipo = 'baixa_pago') as baixa_pago,
           sum(l.valor) filter (where l.tipo = 'ajuste')     as ajuste,
           count(*)::int as qtd
      from public.pdd_lancamentos l group by l.mes
  ),
  manual_perda as (select m.mes_baixa as mes, count(*)::int as qtd from public.perdas_manuais m group by m.mes_baixa),
  meses as (
    select g::date as mes from cfg, generate_series((cfg.m0 + interval '1 month'), date_trunc('month', p_ate::timestamp), interval '1 month') g
  ),
  mov as (
    select m.mes,
           coalesce(n.qtd, 0) as qtd,
           round(coalesce(n.v, 0) + coalesce(mn.provisao, 0), 2)    as nova,
           round(coalesce(pg.v, 0) + coalesce(mn.baixa_pago, 0), 2) as pago,
           round(coalesce(pc.v, 0), 2) as parcial,
           round(coalesce(pe.v, 0), 2) as perda,
           round(coalesce(mn.ajuste, 0), 2) as ajuste,
           coalesce(mn.qtd, 0) + coalesce(mq.qtd, 0) as qtd_manual
      from meses m
      left join nova n on n.mes = m.mes
      left join pago pg on pg.mes = m.mes
      left join parcial pc on pc.mes = m.mes
      left join perda pe on pe.mes = m.mes
      left join manual mn on mn.mes = m.mes
      left join manual_perda mq on mq.mes = m.mes
  )
  select mov.mes, mov.qtd, mov.nova, mov.pago, mov.parcial, mov.perda, mov.ajuste,
         mov.nova - mov.pago - mov.parcial - mov.perda + mov.ajuste,
         (select s0 from cfg) + sum(mov.nova - mov.pago - mov.parcial - mov.perda + mov.ajuste) over (order by mov.mes),
         mov.qtd_manual
    from mov
   order by mov.mes
$$;

revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;

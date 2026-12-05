-- ProFin — atualização 0049 (régua: contato ligado aos títulos, cobrança recomeça do zero quando o título conversado é pago e SLA de pagamento; análise de faturamento reavaliada a cada importação). Para bancos que JÁ rodaram 0048. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0049 — (1) Régua de cobrança: o contato passa a ser ligado aos TÍTULOS conversados; quando eles são pagos o caso termina e, se o cliente tem título
-- novo vencido, a cobrança recomeça do zero (sem andamento, promessa, responsável nem retorno do ciclo anterior). O prazo de pagamento combinado no contato
-- vira um SLA medido contra a data em que o pagamento realmente entrou.
-- (2) Análise de faturamento: a conferência guarda a “foto” da crítica e dos valores no momento em que foi feita; a cada importação do Contas a Receber a
-- análise é recalculada e a conferência volta a ficar pendente se a divergência mudou (reaberta) ou sai da lista de pendências se a divergência normalizou.
-- Pode ser rodado de novo sem erro.

-- ── 1. Régua: títulos tratados no contato ───────────────────────────────────
alter table public.interacoes_cobranca add column if not exists titulos text[] not null default '{}';
alter table public.cobranca_casos      add column if not exists titulos_tratados text[] not null default '{}';

-- O caso (andamento do cliente na régua) está ATIVO enquanto algum título tratado no contato continua vencido; sem títulos registrados (casos antigos), vale a
-- regra anterior: o caso foi tocado depois do vencimento mais antigo de hoje.
create or replace function public.fn_caso_ativo(p_cnpj text) returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((
    select case when cardinality(cc.titulos_tratados) > 0
                then exists (select 1 from public.vw_carteira_vencidos v where v.cnpj = cc.cnpj and v.id_omie = any (cc.titulos_tratados))
                else cc.updated_at::date >= coalesce((select min(v.vencimento) from public.vw_carteira_vencidos v where v.cnpj = cc.cnpj), date '9999-12-31') end
      from public.cobranca_casos cc where cc.cnpj = p_cnpj), false)
$$;

-- Qualquer escrita no caso: sem títulos informados, vale para os vencidos de agora; caso encerrado que é mexido de novo recomeça do zero.
create or replace function public.casos_titulos_trg() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_todos text[];
begin
  select coalesce(array_agg(id_omie), '{}') into v_todos from public.vw_carteira_vencidos where cnpj = new.cnpj;
  if tg_op = 'UPDATE' and not public.fn_caso_ativo(new.cnpj) and new.titulos_tratados is not distinct from old.titulos_tratados then
    if new.status is not distinct from old.status then new.status := 'sem_contato'; end if;
    if new.promessa_data is not distinct from old.promessa_data then new.promessa_data := null; end if;
    if new.promessa_valor is not distinct from old.promessa_valor then new.promessa_valor := null; end if;
    if new.proximo_contato is not distinct from old.proximo_contato then new.proximo_contato := null; end if;
    if new.motivo is not distinct from old.motivo then new.motivo := null; end if;
    if new.responsavel is not distinct from old.responsavel then new.responsavel := null; end if;
    new.titulos_tratados := v_todos;
  end if;
  if cardinality(new.titulos_tratados) = 0 then new.titulos_tratados := v_todos; end if;
  return new;
end $$;
drop trigger if exists trg_casos_a_titulos on public.cobranca_casos;
create trigger trg_casos_a_titulos before insert or update on public.cobranca_casos for each row execute function public.casos_titulos_trg();

-- Casos que estão valendo hoje ficam ligados aos títulos vencidos de agora
update public.cobranca_casos cc
   set titulos_tratados = (select array_agg(v.id_omie) from public.vw_carteira_vencidos v where v.cnpj = cc.cnpj)
 where cardinality(cc.titulos_tratados) = 0
   and exists (select 1 from public.vw_carteira_vencidos v where v.cnpj = cc.cnpj having min(v.vencimento) <= cc.updated_at::date);

-- Registro do contato com os títulos conversados (sem a lista, vale para todos os vencidos do cliente)
drop function if exists public.registrar_contato(text, text, text, text, text, date, date, numeric, text, text);
create or replace function public.registrar_contato(
  p_cnpj            text,
  p_canal           text,
  p_retorno         text,
  p_motivo          text    default null,
  p_observacao      text    default null,
  p_proximo_contato date    default null,
  p_promessa_data   date    default null,
  p_promessa_valor  numeric default null,
  p_status          text    default null,
  p_promessa_base   text    default null,
  p_titulos         text[]  default null
) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v_id     bigint;
  v_status text;
  v_atual  text;
  v_ativo  boolean;
  v_titulos text[];
begin
  if not public.has_role('admin', 'analista', 'cx') then
    raise exception 'Sem permissão para registrar contatos.' using errcode = '42501';
  end if;
  if p_promessa_base is not null and p_promessa_base not in ('original', 'atualizado', 'outro') then
    raise exception 'Base da promessa inválida: use original, atualizado ou outro.';
  end if;

  v_ativo := public.fn_caso_ativo(p_cnpj);
  select status into v_atual from public.cobranca_casos where cnpj = p_cnpj;
  if not v_ativo then v_atual := null; end if;                        -- caso encerrado: o andamento anterior não vale mais

  select coalesce(array_agg(id_omie), '{}') into v_titulos from public.vw_carteira_vencidos where cnpj = p_cnpj;
  if p_titulos is not null and cardinality(p_titulos) > 0 then
    select coalesce(array_agg(t.id_omie), '{}') into v_titulos from public.vw_titulos t where t.cnpj = p_cnpj and t.id_omie = any (p_titulos);
    if cardinality(v_titulos) = 0 then raise exception 'Nenhum dos títulos informados pertence a este cliente.'; end if;
  end if;

  v_status := coalesce(
    p_status,
    case when p_retorno = 'promessa' or p_promessa_data is not null then 'promessa'
         when v_atual in ('negociacao', 'acordo') then v_atual
         else 'em_contato' end);

  if v_status = 'promessa' and p_promessa_data is null then
    raise exception 'Informe a data da promessa de pagamento.';
  end if;

  insert into public.interacoes_cobranca
    (cnpj, canal, retorno, motivo, proximo_contato, promessa_data, promessa_valor, promessa_base, responsavel, observacao, titulos)
  values (p_cnpj, p_canal, p_retorno, p_motivo, p_proximo_contato, p_promessa_data, p_promessa_valor,
          case when p_promessa_data is not null or p_promessa_valor is not null then p_promessa_base end, auth.uid(), p_observacao, v_titulos)
  returning id into v_id;

  insert into public.cobranca_casos (cnpj, status, responsavel, proximo_contato, promessa_data, promessa_valor, motivo, titulos_tratados)
  values (p_cnpj, v_status, auth.uid(), p_proximo_contato,
          case when v_status = 'promessa' then p_promessa_data end,
          case when v_status = 'promessa' then p_promessa_valor end,
          p_motivo, v_titulos)
  on conflict (cnpj) do update set
    status          = excluded.status,
    responsavel     = case when v_ativo then coalesce(public.cobranca_casos.responsavel, excluded.responsavel) else excluded.responsavel end,
    proximo_contato = excluded.proximo_contato,
    promessa_data   = excluded.promessa_data,
    promessa_valor  = excluded.promessa_valor,
    motivo          = case when v_ativo then coalesce(excluded.motivo, public.cobranca_casos.motivo) else excluded.motivo end,
    titulos_tratados = case when v_ativo then (select coalesce(array_agg(distinct x), '{}') from unnest(public.cobranca_casos.titulos_tratados || excluded.titulos_tratados) x)
                            else excluded.titulos_tratados end;

  return v_id;
end $$;

-- SLA de pagamento: o prazo combinado no contato (data do pagamento) contra a data em que o pagamento dos títulos conversados entrou.
-- Pago = todos os títulos do contato recebidos (pago parcialmente nunca conta como pago).
create or replace view public.vw_contatos_sla with (security_invoker = true) as
select i.id as interacao_id, i.cnpj, coalesce(c.nome_fantasia, c.razao_social) as cliente,
       i.data::date as contato_em, i.promessa_data as prazo_pagamento, i.promessa_valor, i.promessa_base, i.titulos,
       t.nfs, t.qtd_titulos, t.qtd_pagos, t.pago_em,
       case when i.promessa_data is not null then i.promessa_data - i.data::date end as prazo_dias,
       case when t.qtd_titulos > 0 and t.qtd_pagos = t.qtd_titulos then t.pago_em - i.data::date end as dias_ate_pagamento,
       case when t.qtd_titulos > 0 and t.qtd_pagos = t.qtd_titulos and i.promessa_data is not null then t.pago_em - i.promessa_data end as dias_de_atraso,
       case when i.promessa_data is null then 'sem_prazo'
            when t.qtd_titulos = 0 then 'sem_titulo'
            when t.qtd_pagos = t.qtd_titulos then case when t.pago_em <= i.promessa_data then 'cumprido' else 'pago_com_atraso' end
            when i.promessa_data >= public.hoje() then 'aguardando'
            else 'vencido' end as situacao_sla
  from public.interacoes_cobranca i
  join public.clientes c on c.cnpj = i.cnpj
  left join lateral (
    select count(*)::int as qtd_titulos, (count(*) filter (where v.pago))::int as qtd_pagos,
           max(v.ultimo_recebimento) filter (where v.pago) as pago_em,
           array_agg(v.nota_fiscal order by v.vencimento) filter (where v.nota_fiscal is not null) as nfs
      from public.vw_titulos v where v.id_omie = any (i.titulos)) t on true
 where cardinality(i.titulos) > 0;

create or replace function public.fn_sla_pagamento_resumo(p_dias int default 90) returns jsonb
language sql stable as $$
  with s as (select * from public.vw_contatos_sla where prazo_pagamento is not null and contato_em >= public.hoje() - p_dias and situacao_sla <> 'sem_titulo')
  select jsonb_build_object(
    'dias', p_dias,
    'contatos', (select count(*)::int from s),
    'cumpridos', (select count(*)::int from s where situacao_sla = 'cumprido'),
    'pagos_com_atraso', (select count(*)::int from s where situacao_sla = 'pago_com_atraso'),
    'aguardando', (select count(*)::int from s where situacao_sla = 'aguardando'),
    'vencidos', (select count(*)::int from s where situacao_sla = 'vencido'),
    'pct_cumprido', (select case when count(*) filter (where situacao_sla in ('cumprido', 'pago_com_atraso', 'vencido')) > 0
                                 then round((count(*) filter (where situacao_sla = 'cumprido'))::numeric / (count(*) filter (where situacao_sla in ('cumprido', 'pago_com_atraso', 'vencido'))), 4) end from s),
    'media_dias_ate_pagamento', (select round(avg(dias_ate_pagamento), 1) from s where dias_ate_pagamento is not null),
    'media_dias_de_atraso', (select round(avg(dias_de_atraso) filter (where dias_de_atraso > 0), 1) from s where dias_de_atraso is not null)
  )
$$;

-- ── 2. Análise de faturamento: conferência com “foto” e reavaliação a cada importação ──
alter table public.analise_faturamento_conferencia
  add column if not exists critica_conferida text,
  add column if not exists mes_2_conferido numeric,
  add column if not exists mes_1_conferido numeric,
  add column if not exists mes_0_conferido numeric;

create or replace function public.fn_critica_rotulo(p text) returns text language sql immutable as $$
  select case p when 'novo' then 'Faturamento novo' when 'nao_faturou_mes_passado' then 'Não faturou mês passado' when 'dois_meses_sem_faturar' then '2 meses sem faturar'
                when 'sem_faturamento_mes_atual' then 'Sem faturamento no mês' when 'queda' then 'Queda acima do limite' when 'alta' then 'Alta acima do limite'
                when 'sem_condicao' then 'Sem condição' else coalesce(p, 'sem crítica') end
$$;

-- Faturamento por cliente em M-2, M-1 e M (até o dia de corte) e a crítica de cada um, sem a conferência
create or replace function public.fn_analise_faturamento_base(p_competencia date default public.hoje())
returns table (cnpj text, cliente text, mes_2 numeric, mes_1 numeric, mes_0 numeric, variacao numeric, critica text)
language sql stable as $$
  with p as (
    select date_trunc('month', p_competencia)::date                                         as m0,
           (date_trunc('month', p_competencia) - interval '1 month')::date                  as m1,
           (date_trunc('month', p_competencia) - interval '2 months')::date                 as m2,
           least(date_trunc('month', p_competencia)::date + (public.param('analise_faturamento_dia')::int - 1),
                 (date_trunc('month', p_competencia) + interval '1 month')::date - 1)       as corte
  ), f as (
    select t.cnpj,
           coalesce(sum(t.valor_conta) filter (where t.emissao >= p.m2 and t.emissao < p.m1), 0) as v2,
           coalesce(sum(t.valor_conta) filter (where t.emissao >= p.m1 and t.emissao < p.m0), 0) as v1,
           coalesce(sum(t.valor_conta) filter (where t.emissao >= p.m0 and t.emissao <= p.corte), 0) as v0
      from public.titulos t, p
     where t.emissao >= p.m2 and t.emissao <= p.corte
       and lower(t.situacao) not like '%cancelad%'
       and public.fn_categoria_operacional(t.categoria)
       and nullif(trim(coalesce(t.numero_contrato, '')), '') is not null      -- só faturamento COM contrato
     group by t.cnpj
  )
  select f.cnpj, coalesce(c.nome_fantasia, c.razao_social, f.cnpj), f.v2, f.v1, f.v0,
         case when f.v1 <> 0 then round((f.v0 - f.v1) / f.v1, 6) end,
         public.fn_critica_faturamento(f.v2, f.v1, f.v0, public.param('analise_fat_queda_pct'), public.param('analise_fat_alta_pct'))
    from f left join public.clientes c on c.cnpj = f.cnpj
   where f.v2 <> 0 or f.v1 <> 0 or f.v0 <> 0
$$;

-- As conferências já feitas passam a valer para a situação de hoje (foto de partida)
do $$
declare c date;
begin
  for c in select distinct competencia from public.analise_faturamento_conferencia where conferido and critica_conferida is null and mes_1_conferido is null loop
    update public.analise_faturamento_conferencia cf
       set critica_conferida = b.critica, mes_2_conferido = b.mes_2, mes_1_conferido = b.mes_1, mes_0_conferido = b.mes_0
      from public.fn_analise_faturamento_base(c) b
     where cf.competencia = c and cf.cnpj = b.cnpj and cf.conferido;
  end loop;
end $$;

-- A análise com a situação da conferência:
--   conferida   crítica igual à da conferência e valores iguais
--   reaberta    estava conferida, mas a crítica ou os valores mudaram depois de uma importação → volta a ser pendente
--   pendente    crítica ainda não conferida (inclui divergência nova)
--   normalizada estava conferida e a divergência deixou de existir → sai das pendências
--   sem_critica sem divergência
drop function if exists public.fn_analise_faturamento(date);
create or replace function public.fn_analise_faturamento(p_competencia date default public.hoje())
returns table (cnpj text, cliente text, mes_2 numeric, mes_1 numeric, mes_0 numeric, variacao numeric, critica text,
               conferido boolean, observacao text, conferido_em timestamptz, conferido_por uuid, motivo text,
               situacao_conferencia text, motivo_reabertura text)
language sql stable as $$
  with j as (
    select b.*, cf.conferido as cf_conf, cf.observacao as cf_obs, cf.conferido_em as cf_em, cf.conferido_por as cf_por, cf.motivo as cf_motivo,
           cf.critica_conferida, cf.mes_2_conferido, cf.mes_1_conferido, cf.mes_0_conferido
      from public.fn_analise_faturamento_base(p_competencia) b
      left join public.analise_faturamento_conferencia cf on cf.competencia = date_trunc('month', p_competencia)::date and cf.cnpj = b.cnpj
  ), k as (
    select j.*, (coalesce(j.cf_conf, false) and j.critica is not null
                 and j.critica is not distinct from coalesce(j.critica_conferida, j.critica)
                 and abs(coalesce(j.mes_2_conferido, j.mes_2) - j.mes_2) < 0.5
                 and abs(coalesce(j.mes_1_conferido, j.mes_1) - j.mes_1) < 0.5
                 and abs(coalesce(j.mes_0_conferido, j.mes_0) - j.mes_0) < 0.5) as vale
      from j
  )
  select k.cnpj, k.cliente, k.mes_2, k.mes_1, k.mes_0, k.variacao, k.critica,
         k.vale, k.cf_obs, k.cf_em, k.cf_por, k.cf_motivo,
         case when k.critica is null then case when coalesce(k.cf_conf, false) and k.critica_conferida is not null then 'normalizada' else 'sem_critica' end
              when k.vale then 'conferida'
              when coalesce(k.cf_conf, false) then 'reaberta'
              else 'pendente' end,
         case when k.critica is not null and coalesce(k.cf_conf, false) and not k.vale then
                case when k.critica is distinct from coalesce(k.critica_conferida, k.critica)
                     then 'A crítica mudou de “' || public.fn_critica_rotulo(k.critica_conferida) || '” para “' || public.fn_critica_rotulo(k.critica) || '” depois da última importação'
                     else 'Os valores mudaram depois da conferência (mês anterior: ' || public.fat_brl(k.mes_1_conferido) || ' → ' || public.fat_brl(k.mes_1) ||
                          '; mês atual: ' || public.fat_brl(k.mes_0_conferido) || ' → ' || public.fat_brl(k.mes_0) || ')' end
         end
    from k
   order by k.cliente
$$;

create or replace function public.fn_analise_faturamento_resumo(p_competencia date default public.hoje()) returns jsonb
language sql stable as $$
  with a as (select * from public.fn_analise_faturamento(p_competencia))
  select jsonb_build_object(
    'competencia', date_trunc('month', p_competencia)::date,
    'corte', least(date_trunc('month', p_competencia)::date + (public.param('analise_faturamento_dia')::int - 1), (date_trunc('month', p_competencia) + interval '1 month')::date - 1),
    'clientes', (select count(*)::int from a),
    'criticas', (select count(*)::int from a where critica is not null),
    'conferidas', (select count(*)::int from a where critica is not null and conferido),
    'reabertas', (select count(*)::int from a where situacao_conferencia = 'reaberta'),
    'normalizadas', (select count(*)::int from a where situacao_conferencia = 'normalizada'),
    'pct_conferidas', (select case when count(*) filter (where critica is not null) > 0
                                   then round((count(*) filter (where critica is not null and conferido))::numeric / (count(*) filter (where critica is not null)), 4) end from a),
    'fat_mes_2', (select coalesce(round(sum(mes_2), 2), 0) from a),
    'fat_mes_1', (select coalesce(round(sum(mes_1), 2), 0) from a),
    'fat_mes_0', (select coalesce(round(sum(mes_0), 2), 0) from a),
    'variacao_total', (select case when sum(mes_1) <> 0 then round((sum(mes_0) - sum(mes_1)) / sum(mes_1), 6) end from a),
    'por_motivo', coalesce((select jsonb_object_agg(motivo, qtd) from (select motivo, count(*)::int as qtd from a where motivo is not null group by motivo) m), '{}'::jsonb),
    'por_critica', coalesce((select jsonb_object_agg(critica, jsonb_build_object('qtd', qtd, 'conferidas', conf))
                               from (select critica, count(*)::int as qtd, (count(*) filter (where conferido))::int as conf from a where critica is not null group by critica) x), '{}'::jsonb)
  )
$$;

-- Conferir grava a foto da crítica e dos valores do momento; desmarcar mantém só a observação e o motivo
create or replace function public.conferir_analise_faturamento(p_competencia date, p_cnpj text, p_conferido boolean, p_observacao text default null, p_motivo text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_comp date := date_trunc('month', p_competencia)::date; v_motivo text := nullif(trim(coalesce(p_motivo, '')), '');
        v_cr text; v2 numeric; v1 numeric; v0 numeric;
begin
  if not public.has_role('admin', 'analista') then
    raise exception 'Sem permissão para conferir a análise de faturamento.' using errcode = '42501';
  end if;
  if v_motivo is not null and not exists (select 1 from public.analise_faturamento_motivos m where m.motivo = v_motivo and m.ativo) then
    raise exception 'Motivo inválido: %', v_motivo;
  end if;
  select b.critica, b.mes_2, b.mes_1, b.mes_0 into v_cr, v2, v1, v0 from public.fn_analise_faturamento_base(v_comp) b where b.cnpj = p_cnpj;
  insert into public.analise_faturamento_conferencia (competencia, cnpj, conferido, observacao, motivo, conferido_por, conferido_em, critica_conferida, mes_2_conferido, mes_1_conferido, mes_0_conferido)
  values (v_comp, p_cnpj, p_conferido, nullif(trim(coalesce(p_observacao, '')), ''), v_motivo, case when p_conferido then auth.uid() end, case when p_conferido then now() end, v_cr, v2, v1, v0)
  on conflict (competencia, cnpj) do update
     set conferido = excluded.conferido, observacao = excluded.observacao, motivo = excluded.motivo,
         conferido_por = case when excluded.conferido then case when analise_faturamento_conferencia.conferido and analise_faturamento_conferencia.critica_conferida is not distinct from excluded.critica_conferida
                                                              and analise_faturamento_conferencia.mes_0_conferido is not distinct from excluded.mes_0_conferido and analise_faturamento_conferencia.mes_1_conferido is not distinct from excluded.mes_1_conferido
                                                              then coalesce(analise_faturamento_conferencia.conferido_por, auth.uid()) else auth.uid() end end,
         conferido_em  = case when excluded.conferido then case when analise_faturamento_conferencia.conferido and analise_faturamento_conferencia.critica_conferida is not distinct from excluded.critica_conferida
                                                              and analise_faturamento_conferencia.mes_0_conferido is not distinct from excluded.mes_0_conferido and analise_faturamento_conferencia.mes_1_conferido is not distinct from excluded.mes_1_conferido
                                                              then coalesce(analise_faturamento_conferencia.conferido_em, now()) else now() end end,
         critica_conferida = excluded.critica_conferida, mes_2_conferido = excluded.mes_2_conferido, mes_1_conferido = excluded.mes_1_conferido, mes_0_conferido = excluded.mes_0_conferido;
end $$;

-- Pipeline de cobrança: o andamento do caso depende dos títulos tratados
create or replace view public.vw_pipeline_clientes with (security_invoker = true) as
with venc as (
  select cnpj,
         count(*)                               as qtd_vencidos,
         sum(valor_a_receber)                   as valor_vencido,
         sum(total_atualizado)                  as total_atualizado,
         max(dias_vencidos)                     as maior_atraso,
         min(vencimento)                        as vencimento_mais_antigo,
         (array_agg(etapa_ordem order by dias_vencidos desc))[1] as etapa_ordem_ref,   -- etapa do título mais atrasado (protestado já passa do Cartório)
         count(*) filter (where em_cartorio)    as qtd_cartorio,
         count(*) filter (where enviado_assessoria) as qtd_assessoria,
         bool_or(recuperacao_judicial)          as recuperacao_judicial,
         array_agg(nota_fiscal order by vencimento) filter (where nota_fiscal is not null) as notas,
         array_agg(id_omie) as ids_vencidos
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
         greatest(v.maior_atraso - e.dias_min, 0) as dias_na_etapa,
         (select array_agg(m.id order by m.dias) from public.regua_marcos m where m.dias <= v.maior_atraso) as marcos,
         s.score, s.faixa as faixa_risco, s.motivo as motivo_score,
         i.ultimo_contato, coalesce(i.qtd_contatos, 0) as qtd_contatos,
         -- O andamento só vale enquanto algum título TRATADO no contato continua vencido. Quando eles são pagos e entra título novo vencido,
         -- a cobrança recomeça do zero (casos sem títulos registrados seguem a regra antiga: tocado depois do vencimento mais antigo).
         (cc.cnpj is not null and case when cardinality(cc.titulos_tratados) > 0 then cc.titulos_tratados && v.ids_vencidos
                                       else cc.updated_at::date >= v.vencimento_mais_antigo end) as caso_valido,
         cc.status as caso_status, cc.status_desde, cc.responsavel, cc.proximo_contato, cc.promessa_data, cc.promessa_valor, cc.motivo,
         cfg.sla_sem_contato_dias, cfg.bloqueio_min_titulos
    from venc v
    join public.vw_clientes_resumo r on r.cnpj = v.cnpj
    left join aberto a on a.cnpj = v.cnpj
    left join inter  i on i.cnpj = v.cnpj
    left join public.cobranca_casos cc on cc.cnpj = v.cnpj
    left join public.vw_score_calc s on s.cnpj = v.cnpj
    left join public.regua_etapas e on e.ordem = v.etapa_ordem_ref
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
       end as motivo_acao_hoje,
       -- Aguardando retorno: desde quando o cliente está em "Em contato" e há quantos dias
       case when s.caso_valido and s.status_trabalho = 'em_contato' then (s.status_desde at time zone 'America/Sao_Paulo')::date end as em_contato_desde,
       case when s.caso_valido and s.status_trabalho = 'em_contato' then greatest(public.hoje() - (s.status_desde at time zone 'America/Sao_Paulo')::date, 0) end as dias_aguardando_retorno
  from estado s
  left join public.profiles p on p.id = case when s.caso_valido then s.responsavel end;;

revoke all on public.vw_pipeline_clientes, public.vw_contatos_sla from anon;
grant select on public.vw_pipeline_clientes, public.vw_contatos_sla to authenticated;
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

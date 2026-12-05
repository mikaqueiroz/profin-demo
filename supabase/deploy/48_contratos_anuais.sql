-- ProFin — atualização 0048 (contratos anuais: controle de placa adicional, condições por vigência e faturamento do ciclo). Para bancos que JÁ rodaram 0047. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0048 — Contratos anuais (controle de placa adicional): contratos faturados a cada 12 (ou 6) meses, com uma franquia de placas incluída
-- e cobrança das placas adicionais acumuladas no período. Substitui a planilha “Controle Placa Adicional — CONTRATOS ANUAIS”.
--
-- Modelo:
--   anuais_contratos      contrato, cliente, meses de faturamento, periodicidade, valor da anuidade, se cobra placa adicional
--   anuais_condicoes      franquia de placas e valor da placa adicional por vigência (mudam a cada reajuste)
--   anuais_unidades       unidades (código do Opslog) de cada contrato
--   anuais_placas         placas por mês, histórico vindo da planilha; a partir do consolidado do Opslog (fat_uso) o mês vem sozinho
--   anuais_faturamentos   faturamento do ciclo marcado como feito (anuidade, placas adicionais, NF)
-- Regra: adicional do mês = (placas do contrato − franquia) × valor da placa adicional (zero quando abaixo da franquia; contratos que
-- compensam crédito deixam o saldo negativo); o faturamento do mês soma a anuidade e o adicional dos meses do período
-- (do mês seguinte ao faturamento anterior até o mês do faturamento). Pode ser rodado de novo sem erro.

create table if not exists public.anuais_contratos (
  contrato             text primary key,
  cliente              text,
  cod_empresa          int,
  situacao             text not null default 'Ativo' check (situacao in ('Ativo', 'Suspenso', 'Cancelado')),
  meses_faturamento    int[] check (meses_faturamento is null or meses_faturamento <@ array[1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]),
  periodicidade_meses  int not null default 12 check (periodicidade_meses between 1 and 12),
  valor_total          numeric(14, 2),
  tipo_faturamento     text,
  vendedor             text,
  cobra_adicional      boolean not null default true,
  compensa_credito     boolean not null default false,
  observacao           text,
  origem               text not null default 'importacao' check (origem in ('importacao', 'profin')),
  editado_em           timestamptz,
  editado_por          uuid,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now(),
  updated_by           uuid
);
create table if not exists public.anuais_condicoes (
  contrato               text not null references public.anuais_contratos (contrato) on delete cascade,
  vigencia_inicio        date not null check (vigencia_inicio = date_trunc('month', vigencia_inicio)::date),
  franquia_placas        int,
  valor_placa_adicional  numeric(14, 4),
  regra_adicional        text,
  origem                 text not null default 'planilha' check (origem in ('planilha', 'deduzida', 'profin')),
  primary key (contrato, vigencia_inicio)
);
create table if not exists public.anuais_unidades (
  contrato     text not null references public.anuais_contratos (contrato) on delete cascade,
  cod_empresa  int,
  cod_unidade  int not null,                                   -- 0 = “sem unidade”: a planilha só trazia o total do contrato
  unidade      text,
  primary key (contrato, cod_unidade)
);
create table if not exists public.anuais_placas (
  contrato     text not null,
  cod_unidade  int not null,
  competencia  date not null check (competencia = date_trunc('month', competencia)::date),
  placas       int not null,
  primary key (contrato, cod_unidade, competencia),
  foreign key (contrato, cod_unidade) references public.anuais_unidades (contrato, cod_unidade) on delete cascade
);
create table if not exists public.anuais_faturamentos (
  contrato          text not null references public.anuais_contratos (contrato) on delete cascade,
  competencia       date not null check (competencia = date_trunc('month', competencia)::date),
  valor_anuidade    numeric(14, 2),
  valor_adicional   numeric(14, 2),
  nf                text,
  nota              text,
  origem            text not null default 'profin' check (origem in ('importacao', 'profin')),
  faturado_em       timestamptz not null default now(),
  por               uuid,
  por_nome          text,
  primary key (contrato, competencia)
);

do $$
declare t text;
begin
  foreach t in array array['anuais_contratos', 'anuais_condicoes', 'anuais_unidades', 'anuais_placas', 'anuais_faturamentos'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_select', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select public.is_member()))', t || '_select', t);
  end loop;
end $$;

drop trigger if exists trg_updated_anuais_contratos on public.anuais_contratos;
create trigger trg_updated_anuais_contratos before update on public.anuais_contratos for each row execute function public.set_updated();
drop trigger if exists trg_audit_anuais_contratos on public.anuais_contratos;
create trigger trg_audit_anuais_contratos after insert or update or delete on public.anuais_contratos for each row execute function public.audit_trigger('contrato');
drop trigger if exists trg_audit_anuais_faturamentos on public.anuais_faturamentos;
create trigger trg_audit_anuais_faturamentos after insert or update or delete on public.anuais_faturamentos for each row execute function public.audit_trigger('contrato');

-- ── Importação da planilha ──────────────────────────────────────────────────
-- Contratos corrigidos no ProFin (editado_em) e condições criadas no ProFin não são sobrescritos. As placas do histórico são repostas.
create or replace function public.importar_anuais(p_contratos jsonb, p_condicoes jsonb, p_unidades jsonb, p_placas jsonb, p_faturados jsonb, p_arquivo text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_c int := 0; v_k int := 0; v_u int := 0; v_p int := 0; v_f int := 0; v_pulados int := 0;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para importar os contratos anuais.' using errcode = '42501'; end if;
  if p_contratos is null or jsonb_typeof(p_contratos) <> 'array' or jsonb_array_length(p_contratos) = 0 then raise exception 'A planilha não trouxe contratos.'; end if;
  select count(*) into v_pulados from jsonb_to_recordset(p_contratos) as x(contrato text) join public.anuais_contratos a on a.contrato = x.contrato and a.editado_em is not null;
  insert into public.anuais_contratos as a (contrato, cliente, cod_empresa, situacao, meses_faturamento, periodicidade_meses, valor_total, tipo_faturamento, vendedor, cobra_adicional, compensa_credito, observacao)
  select x.contrato, x.cliente, x.cod_empresa, coalesce(x.situacao, 'Ativo'), x.meses_faturamento, coalesce(x.periodicidade_meses, 12), x.valor_total, x.tipo_faturamento, x.vendedor, coalesce(x.cobra_adicional, true), coalesce(x.compensa_credito, false), x.observacao
    from jsonb_to_recordset(p_contratos) as x(contrato text, cliente text, cod_empresa int, situacao text, meses_faturamento int[], periodicidade_meses int, valor_total numeric, tipo_faturamento text, vendedor text, cobra_adicional boolean, compensa_credito boolean, observacao text)
  on conflict (contrato) do update set cliente = excluded.cliente, cod_empresa = excluded.cod_empresa, situacao = excluded.situacao, meses_faturamento = excluded.meses_faturamento,
    periodicidade_meses = excluded.periodicidade_meses, valor_total = excluded.valor_total, tipo_faturamento = excluded.tipo_faturamento, vendedor = excluded.vendedor,
    cobra_adicional = excluded.cobra_adicional, compensa_credito = excluded.compensa_credito, observacao = excluded.observacao
   where a.editado_em is null;
  get diagnostics v_c = row_count;
  if p_condicoes is not null and jsonb_typeof(p_condicoes) = 'array' and jsonb_array_length(p_condicoes) > 0 then
    insert into public.anuais_condicoes as k (contrato, vigencia_inicio, franquia_placas, valor_placa_adicional, regra_adicional, origem)
    select x.contrato, x.vigencia_inicio, x.franquia_placas, x.valor_placa_adicional, x.regra_adicional, coalesce(x.origem, 'planilha')
      from jsonb_to_recordset(p_condicoes) as x(contrato text, vigencia_inicio date, franquia_placas int, valor_placa_adicional numeric, regra_adicional text, origem text)
     where exists (select 1 from public.anuais_contratos a where a.contrato = x.contrato)
    on conflict (contrato, vigencia_inicio) do update set franquia_placas = excluded.franquia_placas, valor_placa_adicional = excluded.valor_placa_adicional, regra_adicional = excluded.regra_adicional, origem = excluded.origem
     where k.origem <> 'profin';
    get diagnostics v_k = row_count;
  end if;
  if p_unidades is not null and jsonb_typeof(p_unidades) = 'array' and jsonb_array_length(p_unidades) > 0 then
    insert into public.anuais_unidades as u (contrato, cod_empresa, cod_unidade, unidade)
    select x.contrato, x.cod_empresa, x.cod_unidade, x.unidade from jsonb_to_recordset(p_unidades) as x(contrato text, cod_empresa int, cod_unidade int, unidade text)
     where exists (select 1 from public.anuais_contratos a where a.contrato = x.contrato)
    on conflict (contrato, cod_unidade) do update set cod_empresa = coalesce(excluded.cod_empresa, u.cod_empresa), unidade = coalesce(excluded.unidade, u.unidade);
    get diagnostics v_u = row_count;
  end if;
  if p_placas is not null and jsonb_typeof(p_placas) = 'array' and jsonb_array_length(p_placas) > 0 then
    insert into public.anuais_placas (contrato, cod_unidade, competencia, placas)
    select x.contrato, x.cod_unidade, x.competencia, x.placas from jsonb_to_recordset(p_placas) as x(contrato text, cod_unidade int, competencia date, placas int)
     where exists (select 1 from public.anuais_unidades u where u.contrato = x.contrato and u.cod_unidade = x.cod_unidade)
    on conflict (contrato, cod_unidade, competencia) do update set placas = excluded.placas;
    get diagnostics v_p = row_count;
  end if;
  if p_faturados is not null and jsonb_typeof(p_faturados) = 'array' and jsonb_array_length(p_faturados) > 0 then
    insert into public.anuais_faturamentos (contrato, competencia, origem, nota)
    select x.contrato, x.competencia, 'importacao', 'Marcado como feito (“ok”) na planilha de controle' from jsonb_to_recordset(p_faturados) as x(contrato text, competencia date)
     where exists (select 1 from public.anuais_contratos a where a.contrato = x.contrato)
    on conflict (contrato, competencia) do nothing;
    get diagnostics v_f = row_count;
  end if;
  return jsonb_build_object('contratos', v_c, 'mantidos_por_correcao', v_pulados, 'condicoes', v_k, 'unidades', v_u, 'placas', v_p, 'faturados', v_f);
end $$;

-- ── Cadastro e correção pelo ProFin ─────────────────────────────────────────
create or replace function public.anuais_salvar_contrato(p_contrato text, p_campos jsonb, p_condicao jsonb default null, p_unidades jsonb default null) returns void
language plpgsql security definer set search_path = public as $$
declare r public.anuais_contratos; c public.anuais_condicoes; v_contrato text := nullif(trim(coalesce(p_contrato, '')), '');
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para cadastrar contratos anuais.' using errcode = '42501'; end if;
  if v_contrato is null then raise exception 'Informe o número do contrato (Omie).'; end if;
  r := jsonb_populate_record(null::public.anuais_contratos, coalesce(p_campos, '{}'::jsonb));
  if not exists (select 1 from public.anuais_contratos where contrato = v_contrato) then
    insert into public.anuais_contratos (contrato, origem, editado_em, editado_por) values (v_contrato, 'profin', now(), auth.uid());
  end if;
  update public.anuais_contratos a set
    cliente = case when p_campos ? 'cliente' then r.cliente else a.cliente end,
    cod_empresa = case when p_campos ? 'cod_empresa' then r.cod_empresa else a.cod_empresa end,
    situacao = case when p_campos ? 'situacao' then coalesce(r.situacao, 'Ativo') else a.situacao end,
    meses_faturamento = case when p_campos ? 'meses_faturamento' then r.meses_faturamento else a.meses_faturamento end,
    periodicidade_meses = case when p_campos ? 'periodicidade_meses' then coalesce(r.periodicidade_meses, 12) else a.periodicidade_meses end,
    valor_total = case when p_campos ? 'valor_total' then r.valor_total else a.valor_total end,
    tipo_faturamento = case when p_campos ? 'tipo_faturamento' then r.tipo_faturamento else a.tipo_faturamento end,
    vendedor = case when p_campos ? 'vendedor' then r.vendedor else a.vendedor end,
    cobra_adicional = case when p_campos ? 'cobra_adicional' then coalesce(r.cobra_adicional, true) else a.cobra_adicional end,
    compensa_credito = case when p_campos ? 'compensa_credito' then coalesce(r.compensa_credito, false) else a.compensa_credito end,
    observacao = case when p_campos ? 'observacao' then r.observacao else a.observacao end,
    editado_em = now(), editado_por = auth.uid()
   where a.contrato = v_contrato;
  if p_condicao is not null and p_condicao ? 'vigencia_inicio' then
    c := jsonb_populate_record(null::public.anuais_condicoes, p_condicao);
    insert into public.anuais_condicoes (contrato, vigencia_inicio, franquia_placas, valor_placa_adicional, regra_adicional, origem)
    values (v_contrato, date_trunc('month', c.vigencia_inicio)::date, c.franquia_placas, c.valor_placa_adicional, c.regra_adicional, 'profin')
    on conflict (contrato, vigencia_inicio) do update set franquia_placas = excluded.franquia_placas, valor_placa_adicional = excluded.valor_placa_adicional, regra_adicional = excluded.regra_adicional, origem = 'profin';
  end if;
  if p_unidades is not null and jsonb_typeof(p_unidades) = 'array' and jsonb_array_length(p_unidades) > 0 then
    insert into public.anuais_unidades as u (contrato, cod_empresa, cod_unidade, unidade)
    select v_contrato, x.cod_empresa, x.cod_unidade, x.unidade from jsonb_to_recordset(p_unidades) as x(cod_empresa int, cod_unidade int, unidade text) where x.cod_unidade is not null
    on conflict (contrato, cod_unidade) do update set cod_empresa = coalesce(excluded.cod_empresa, u.cod_empresa), unidade = coalesce(excluded.unidade, u.unidade);
  end if;
end $$;

create or replace function public.anuais_remover_unidade(p_contrato text, p_cod_unidade int) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  delete from public.anuais_unidades where contrato = p_contrato and cod_unidade = p_cod_unidade;
end $$;

create or replace function public.anuais_remover_condicao(p_contrato text, p_vigencia date) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  delete from public.anuais_condicoes where contrato = p_contrato and vigencia_inicio = date_trunc('month', p_vigencia)::date;
end $$;

-- Marca o faturamento do ciclo como feito (valores efetivamente faturados e NF) ou reabre.
create or replace function public.anuais_faturar(p_contrato text, p_competencia date, p_valor_anuidade numeric, p_valor_adicional numeric, p_nf text default null, p_nota text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_nome text;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para marcar o faturamento.' using errcode = '42501'; end if;
  if not exists (select 1 from public.anuais_contratos where contrato = p_contrato) then raise exception 'Contrato anual % não encontrado.', p_contrato; end if;
  select nome into v_nome from public.profiles where id = auth.uid();
  insert into public.anuais_faturamentos (contrato, competencia, valor_anuidade, valor_adicional, nf, nota, origem, faturado_em, por, por_nome)
  values (p_contrato, date_trunc('month', p_competencia)::date, p_valor_anuidade, p_valor_adicional, nullif(trim(coalesce(p_nf, '')), ''), nullif(trim(coalesce(p_nota, '')), ''), 'profin', now(), auth.uid(), v_nome)
  on conflict (contrato, competencia) do update set valor_anuidade = excluded.valor_anuidade, valor_adicional = excluded.valor_adicional, nf = excluded.nf, nota = excluded.nota, origem = 'profin', faturado_em = now(), por = auth.uid(), por_nome = v_nome;
end $$;

create or replace function public.anuais_reabrir(p_contrato text, p_competencia date) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão.' using errcode = '42501'; end if;
  delete from public.anuais_faturamentos where contrato = p_contrato and competencia = date_trunc('month', p_competencia)::date;
end $$;

-- ── Placas por mês e adicional ──────────────────────────────────────────────
-- Placas de cada unidade do contrato por mês: o consolidado do Opslog (fat_uso) vale sobre o histórico da planilha.
create or replace view public.vw_anuais_placas with (security_invoker = true) as
select u.contrato, u.cod_unidade, m.competencia, coalesce(f.placas, p.placas) as placas,
       case when f.placas is not null then 'Opslog' else 'planilha' end as fonte
  from public.anuais_unidades u
  join public.anuais_contratos c on c.contrato = u.contrato
  cross join lateral (
    select p2.competencia from public.anuais_placas p2 where p2.contrato = u.contrato and p2.cod_unidade = u.cod_unidade
    union select f2.competencia from public.fat_uso f2 where u.cod_unidade <> 0 and f2.cod_empresa = coalesce(u.cod_empresa, c.cod_empresa) and f2.cod_unidade = u.cod_unidade) m
  left join public.fat_uso f on u.cod_unidade <> 0 and f.competencia = m.competencia and f.cod_empresa = coalesce(u.cod_empresa, c.cod_empresa) and f.cod_unidade = u.cod_unidade
  left join public.anuais_placas p on p.contrato = u.contrato and p.cod_unidade = u.cod_unidade and p.competencia = m.competencia;

-- Placas do contrato por mês (a “unidade 0” da planilha só vale enquanto não houver unidades cadastradas com dado no mês) e adicional do mês
create or replace view public.vw_anuais_mensal with (security_invoker = true) as
select v.contrato, v.competencia, sum(v.placas)::int as placas, count(*)::int as unidades, bool_or(v.fonte = 'Opslog') as opslog,
       k.franquia_placas, k.valor_placa_adicional,
       case when not c.cobra_adicional or k.franquia_placas is null or k.valor_placa_adicional is null then null
            when c.compensa_credito then (sum(v.placas) - k.franquia_placas) * k.valor_placa_adicional
            else greatest(sum(v.placas) - k.franquia_placas, 0) * k.valor_placa_adicional end as adicional
  from public.vw_anuais_placas v
  join public.anuais_contratos c on c.contrato = v.contrato
  left join lateral (select kk.franquia_placas, kk.valor_placa_adicional from public.anuais_condicoes kk where kk.contrato = v.contrato and kk.vigencia_inicio <= v.competencia order by kk.vigencia_inicio desc limit 1) k on true
 where v.placas is not null
   and not (v.cod_unidade = 0 and exists (select 1 from public.vw_anuais_placas o where o.contrato = v.contrato and o.competencia = v.competencia and o.cod_unidade <> 0 and o.placas is not null))
 group by v.contrato, v.competencia, k.franquia_placas, k.valor_placa_adicional, c.cobra_adicional, c.compensa_credito;

-- Contratos anuais que faturam em uma competência: anuidade + placas adicionais do período, com o estado do faturamento
create or replace function public.fn_anuais_mes(p_competencia date) returns table (
  contrato text, cliente text, situacao text, periodicidade_meses int, meses_faturamento int[], valor_anuidade numeric, cobra_adicional boolean,
  franquia_placas int, valor_placa_adicional numeric, placas_atual int, meses_com_dado int, meses_esperados int, adicional_periodo numeric, total_calculado numeric,
  faturado boolean, faturado_em timestamptz, valor_faturado numeric, nf text, nota text, alerta text)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  k as (select a.* from public.anuais_contratos a, c where extract(month from c.comp)::int = any(a.meses_faturamento)),
  per as (
    select k.contrato, g::date as competencia
      from k, c, lateral generate_series((c.comp - make_interval(months => k.periodicidade_meses - 1))::date, c.comp, interval '1 month') g),
  m as (
    select per.contrato, count(mm.placas) as com_dado, sum(mm.adicional) as adicional,
           max(mm.placas) filter (where mm.competencia = (select comp from c)) as placas_atual
      from per left join public.vw_anuais_mensal mm on mm.contrato = per.contrato and mm.competencia = per.competencia group by per.contrato),
  cond as (
    select k.contrato, (select kk.franquia_placas from public.anuais_condicoes kk, c where kk.contrato = k.contrato and kk.vigencia_inicio <= c.comp order by kk.vigencia_inicio desc limit 1) as franquia,
           (select kk.valor_placa_adicional from public.anuais_condicoes kk, c where kk.contrato = k.contrato and kk.vigencia_inicio <= c.comp order by kk.vigencia_inicio desc limit 1) as valor
      from k)
  select k.contrato, k.cliente, k.situacao, k.periodicidade_meses, k.meses_faturamento, k.valor_total, k.cobra_adicional, cond.franquia, cond.valor,
         m.placas_atual::int, m.com_dado::int, k.periodicidade_meses, case when k.cobra_adicional then m.adicional end,
         round(coalesce(k.valor_total, 0) + coalesce(case when k.cobra_adicional then m.adicional end, 0), 2),
         (f.contrato is not null), f.faturado_em, case when f.contrato is not null then coalesce(f.valor_anuidade, 0) + coalesce(f.valor_adicional, 0) end, f.nf, f.nota,
         case when k.situacao <> 'Ativo' then 'situacao'
              when k.valor_total is null then 'sem_valor'
              when k.cobra_adicional and (cond.franquia is null or cond.valor is null) then 'sem_regra'
              when k.cobra_adicional and m.com_dado < k.periodicidade_meses then 'dados_incompletos' end
    from k join m on m.contrato = k.contrato join cond on cond.contrato = k.contrato cross join c
    left join public.anuais_faturamentos f on f.competencia = c.comp and f.contrato = k.contrato
   order by k.cliente
$$;

-- Mês a mês do período de um faturamento: placas, excedente da franquia e adicional
create or replace function public.fn_anuais_serie(p_contrato text, p_competencia date) returns table (
  competencia date, placas int, unidades int, fonte text, franquia_placas int, valor_placa_adicional numeric, excedente int, adicional numeric)
language sql stable as $$
  with a as (select * from public.anuais_contratos where contrato = p_contrato),
  c as (select date_trunc('month', p_competencia)::date as comp)
  select g::date, mm.placas, mm.unidades,
         case when mm.competencia is null then null when mm.opslog then 'Opslog' else 'planilha' end,
         mm.franquia_placas, mm.valor_placa_adicional,
         case when mm.franquia_placas is null then null else mm.placas - mm.franquia_placas end,
         mm.adicional
    from a cross join c cross join lateral generate_series((c.comp - make_interval(months => a.periodicidade_meses - 1))::date, c.comp, interval '1 month') g
    left join public.vw_anuais_mensal mm on mm.contrato = a.contrato and mm.competencia = g::date
   order by g
$$;

-- Todos os contratos anuais com o próximo faturamento e a situação atual
create or replace view public.vw_anuais_contratos with (security_invoker = true) as
select a.*,
       (select min(d::date) from generate_series(date_trunc('month', public.hoje())::date, (date_trunc('month', public.hoje()) + interval '23 months')::date, interval '1 month') d
         where extract(month from d)::int = any(a.meses_faturamento)) as proximo_faturamento,
       (select max(f.competencia) from public.anuais_faturamentos f where f.contrato = a.contrato) as ultimo_faturamento,
       (select m.competencia from public.vw_anuais_mensal m where m.contrato = a.contrato and m.competencia <= date_trunc('month', public.hoje())::date order by m.competencia desc limit 1) as competencia_placas,
       (select m.placas from public.vw_anuais_mensal m where m.contrato = a.contrato and m.competencia <= date_trunc('month', public.hoje())::date order by m.competencia desc limit 1) as placas_atual,
       (select k.franquia_placas from public.anuais_condicoes k where k.contrato = a.contrato and k.vigencia_inicio <= date_trunc('month', public.hoje())::date order by k.vigencia_inicio desc limit 1) as franquia_placas,
       (select k.valor_placa_adicional from public.anuais_condicoes k where k.contrato = a.contrato and k.vigencia_inicio <= date_trunc('month', public.hoje())::date order by k.vigencia_inicio desc limit 1) as valor_placa_adicional,
       (select k.regra_adicional from public.anuais_condicoes k where k.contrato = a.contrato order by k.vigencia_inicio desc limit 1) as regra_adicional,
       (select count(*) from public.anuais_unidades u where u.contrato = a.contrato)::int as unidades
  from public.anuais_contratos a;

-- ── Faturamento mensal: contratos anuais só entram no mês em que faturam ──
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
       (an.contrato is not null and extract(month from a.competencia)::int = any(an.meses_faturamento)) as anual_fatura_no_mes
  from agg a
  left join public.anuais_contratos an on an.contrato = a.contrato and an.situacao = 'Ativo'
  left join public.contratos k on k.numero = a.contrato
  left join public.clientes cl on cl.cnpj = k.cnpj
  left join prova p  on p.competencia = a.competencia and p.contrato = a.contrato
  left join prova pa on pa.competencia = (a.competencia - interval '1 month')::date and pa.contrato = a.contrato;

create or replace function public.fat_excecoes(p_competencia date) returns table (
  chave text, tipo text, severidade text, contrato text, empresa text, unidade text, item_id bigint, detalhe text, revisada boolean, revisao text, nota text)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp, (date_trunc('month', p_competencia) + interval '1 month')::date - 1 as fim),
  it as (select i.*, u.placas as uso_placas, (u.cod_unidade is not null) as tem_uso, u.usada_para
           from public.fat_itens i left join public.fat_uso u on u.competencia = (select comp from c) and u.cod_empresa = i.cod_empresa and u.cod_unidade = i.cod_unidade),
  dup as (select cod_unidade, codigo_produto, modo, count(*) as n from public.fat_itens where status = 'ATIVO' group by 1, 2, 3 having count(*) > 1),
  -- preço concentrado: o contrato e serviço tem preço em um item e outras unidades ativas sem preço próprio
  pr as (select contrato, codigo_produto, min(id) as ref_id from it
          where status = 'ATIVO' and not soma_grupo and (fx1_valor is not null or coalesce(placa_fixo, 0) > 0 or coalesce(valor_fixo, 0) > 0 or coalesce(kit_valor, 0) > 0) group by 1, 2),
  sp as (select contrato, codigo_produto, count(*) as n_sem from it
          where status = 'ATIVO' and not soma_grupo and coalesce(uso_placas, 0) > 0 and fx1_valor is null and coalesce(placa_fixo, 0) = 0 and coalesce(valor_fixo, 0) = 0 and coalesce(kit_valor, 0) = 0 group by 1, 2),
  ex as (
    -- cadastro
    select 'status_vazio'::text as tipo, 'alerta'::text as sev, i.contrato, i.empresa, i.unidade, i.id as item_id, 'Item sem status' as detalhe from it i where i.status is null
    union all select 'modo_vazio', 'alerta', i.contrato, i.empresa, i.unidade, i.id, 'Item ativo sem modo de cobrança (valor ' || coalesce(i.produto, 'sem produto') || ')' from it i where i.status = 'ATIVO' and i.modo is null
    union all select 'modo_descontinuado', 'alerta', i.contrato, i.empresa, i.unidade, i.id, 'Modo PLACA/COLABORADOR foi descontinuado: reclassificar' from it i where i.status = 'ATIVO' and i.modo = 'PLACA/COLABORADOR'
    union all select 'produto_vazio', 'alerta', i.contrato, i.empresa, i.unidade, i.id, 'Item ativo sem código de produto (SRV)' from it i where i.status = 'ATIVO' and i.codigo_produto is null and coalesce(i.modo, '') <> 'SEM COBRANÇA'
    union all select 'modo_incorreto', 'alerta', i.contrato, i.empresa, i.unidade, i.id,
           'Modo PLACA-FAIXA sem faixas, mas com valor por placa (R$ ' || public.fat_brl(i.placa_fixo) || '): trocar o modo para PLACA-FIXO' from it i
     where i.status = 'ATIVO' and i.modo = 'PLACA-FAIXA' and i.fx1_valor is null and coalesce(i.placa_fixo, 0) > 0
    union all select 'faixa_concentrada', 'info', i.contrato, i.empresa, i.unidade, i.id,
           'Preço cadastrado só nesta unidade; ' || sp.n_sem || ' outra(s) unidade(s) do mesmo contrato e serviço têm placas e estão sem preço. Se a cobrança é pela soma das placas, marque “somar placas” nos itens'
      from pr join sp on sp.contrato = pr.contrato and sp.codigo_produto is not distinct from pr.codigo_produto join it i on i.id = pr.ref_id
    union all select 'sem_preco', case when coalesce(i.uso_placas, 0) > 0 or i.modo in ('VALOR FIXO', 'POR KIT') then 'alerta' else 'info' end, i.contrato, i.empresa, i.unidade, i.id,
           'Item ativo (' || i.modo || ') sem o preço necessário no cadastro' from it i
      left join pr on pr.contrato = i.contrato and pr.codigo_produto is not distinct from i.codigo_produto
     where pr.ref_id is null and i.status = 'ATIVO' and not i.soma_grupo and ((i.modo = 'PLACA-FAIXA' and i.fx1_valor is null and coalesce(i.placa_fixo, 0) = 0) or (i.modo = 'PLACA-FIXO' and coalesce(i.placa_fixo, 0) = 0)
            or (i.modo = 'VALOR FIXO' and coalesce(i.valor_fixo, 0) = 0) or (i.modo = 'POR KIT' and (coalesce(i.kit_valor, 0) = 0 or coalesce(i.kit_qtd, 0) = 0)))
    union all select 'sem_contrato', 'alerta', i.contrato, i.empresa, i.unidade, i.id, 'Item ativo sem nº de contrato do Omie' from it i where i.status = 'ATIVO' and (i.contrato is null)
    union all select 'contrato_inexistente', 'alerta', i.contrato, i.empresa, i.unidade, i.id, 'Contrato ' || i.contrato || ' não existe nos contratos importados do Omie' from it i
     where i.status = 'ATIVO' and i.contrato is not null and not exists (select 1 from public.contratos k where k.numero = i.contrato)
    union all select 'contrato_nao_ativo', 'alerta', i.contrato, i.empresa, i.unidade, i.id, 'Item ativo em contrato ' || lower(k.situacao) || ' no Omie' from it i join public.contratos k on k.numero = i.contrato
     where i.status = 'ATIVO' and k.situacao <> 'Ativo'
    union all select 'inicio_futuro', 'info', i.contrato, i.empresa, i.unidade, i.id, 'Início da cobrança em ' || to_char(i.inicio_cobranca, 'DD/MM/YYYY') || ': ainda não fatura' from it i, c where i.status = 'ATIVO' and i.inicio_cobranca > c.fim
    union all select 'duplicidade', 'info', i.contrato, i.empresa, i.unidade, i.id, 'Há ' || d.n || ' itens ativos iguais (unidade, serviço e modo): conferir duplicidade' from it i join dup d on d.cod_unidade = i.cod_unidade and d.codigo_produto is not distinct from i.codigo_produto and d.modo is not distinct from i.modo where i.status = 'ATIVO'
    union all select 'obs_regra', 'info', i.contrato, i.empresa, i.unidade, i.id, 'Observação indica regra (' || left(i.observacao, 70) || '): conferir se está no cadastro (soma de placas ou desconto)' from it i
     where i.status = 'ATIVO' and not i.revisado and i.observacao ~* '(desconto|isen[cç]|cortesia|gratuit)' and i.desconto_pct is null
    union all select 'soma_placas_obs', 'info', i.contrato, i.empresa, i.unidade, i.id, 'Observação pede soma de placas, mas o item não está marcado para somar' from it i
     where i.status = 'ATIVO' and not i.soma_grupo and i.observacao ~* '(some|soma|somar|somando)[^.]{0,45}placas'
    -- uso × cadastro
    union all select 'ativo_sem_uso', 'alerta', i.contrato, i.empresa, i.unidade, i.id, 'Item ativo (' || i.modo || ') sem a unidade no consolidado do mês: placas desconhecidas' from it i
     where i.status = 'ATIVO' and not i.tem_uso and i.modo in ('PLACA-FAIXA', 'PLACA-FIXO')
    union all select 'ativo_placas_zero', 'info', i.contrato, i.empresa, i.unidade, i.id, 'Item ativo (' || i.modo || ') com 0 placas no mês' from it i
     where i.status = 'ATIVO' and i.tem_uso and coalesce(i.uso_placas, 0) = 0 and i.modo in ('PLACA-FAIXA', 'PLACA-FIXO')
    union all select 'ativo_fora_operacao', 'alerta', i.contrato, i.empresa, i.unidade, i.id, 'Opslog marca a unidade como ' || i.usada_para || ', mas o item está ATIVO e cobrando' from it i
     where i.status = 'ATIVO' and i.tem_uso and i.usada_para is not null and i.usada_para <> 'OPERACIONAL'
    union all select 'uso_sem_cobranca', case when i.status in ('EM TESTES', 'SUSPENSO') then 'alerta' else 'info' end, i.contrato, i.empresa, i.unidade, i.id,
           'Unidade operacional com ' || i.uso_placas || ' placas, mas o item está ' || coalesce(i.status, 'sem status') || ': ' ||
           case i.status
             when 'SUSPENSO' then 'confirmar se o contrato continua bloqueado de fato; se voltou a operar, reativar (ATIVO); se não, INATIVO'
             when 'INATIVO' then 'verificar o contrato; se for cancelamento, conferir o prazo de aviso prévio e, se já passou, avisar o CX'
             when 'CANCELADO' then 'verificar o prazo de aviso prévio do cancelamento e, se já passou, avisar o CX'
             when 'EM TESTES' then 'decidir caso a caso se já entra na cobrança; se sim, mudar para ATIVO'
             else 'conferir se já deve entrar na cobrança' end
      from it i
     where i.tem_uso and i.usada_para = 'OPERACIONAL' and coalesce(i.uso_placas, 0) > 0 and i.status in ('INATIVO', 'EM TESTES', 'SUSPENSO', 'IMPLANTAÇÃO', 'CANCELADO')
       and not exists (select 1 from public.fat_itens o where o.cod_empresa = i.cod_empresa and o.cod_unidade = i.cod_unidade and o.status = 'ATIVO')
       and i.id = (select min(o.id) from public.fat_itens o where o.cod_empresa = i.cod_empresa and o.cod_unidade = i.cod_unidade)
    union all select 'unidade_nova', case when coalesce(u.usada_para, '') = 'OPERACIONAL' and coalesce(u.placas, 0) > 0 then 'alerta' else 'info' end, null, u.empresa, u.unidade, null::bigint,
           'Unidade do Opslog (' || coalesce(u.placas, 0) || ' placas, ' || coalesce(u.usada_para, '?') || ') que não está no cadastro: cadastrar com os serviços contratados, alinhando antes com o Atendimento qual módulo a unidade usa'
      from public.fat_uso u, c where u.competencia = c.comp
       and not exists (select 1 from public.fat_itens i where i.cod_empresa = u.cod_empresa and i.cod_unidade = u.cod_unidade)
    union all select 'divergencia_prova', 'info', k.contrato, k.cliente, 'contrato', null::bigint, 'Prova real digitada na planilha R$ ' || public.fat_brl(k.prova_real) || ' × calculado pelo ProFin R$ ' || public.fat_brl(k.valor_novo)
      from public.vw_fat_contratos k, c where k.competencia = c.comp and k.prova_real > 0 and abs(k.valor_novo - k.prova_real) > 1 and k.pendentes_manuais = 0
    union all select 'manual_pendente', 'alerta', l.contrato, l.empresa, l.unidade, l.item_id, 'Linha manual (' || coalesce(l.projeto_omie, l.modo) || ') sem valor no ciclo; referência calculada R$ ' || public.fat_brl(l.valor_calc)
      from public.vw_fat_linhas l, c where l.competencia = c.comp and l.pendente_manual
         and not exists (select 1 from public.anuais_contratos an where an.contrato = l.contrato and an.situacao = 'Ativo' and not (extract(month from c.comp)::int = any(an.meses_faturamento))))
  select e.tipo || ':' || coalesce(e.item_id::text, e.empresa || '/' || e.unidade), e.tipo, e.sev, e.contrato, e.empresa, e.unidade, e.item_id, e.detalhe,
         (r.chave is not null), r.status, r.nota
    from ex e left join public.fat_revisoes r on r.competencia = (select comp from c) and r.chave = e.tipo || ':' || coalesce(e.item_id::text, e.empresa || '/' || e.unidade)
   -- ordem total: a leitura em páginas de 1.000 linhas (limite do PostgREST) não pode repetir nem pular exceções
   order by e.tipo, 1, e.detalhe
$$;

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
    'anuais', jsonb_build_object('total', an.total, 'pendentes', an.pendentes, 'valor_pendente', round(an.valor_pendente, 2)))
    from c, u, ua, i, l, k, ex, h, an;
$$;

revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;
revoke execute on function public.fat_itens_historico_trg() from authenticated;

notify pgrst, 'reload schema';

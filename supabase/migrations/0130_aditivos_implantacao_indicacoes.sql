-- ProFin 0130 — Aditivos e distratos, implantação (cobrança única) e indicações de condutor, por contrato.
-- Vem dos contratos assinados com os clientes (licenciamento do software + aditivos de inclusão de módulos + distrato de aditivo).
--   • contrato_aditivos: cada aditivo (inclusão de módulos), distrato ou outro termo assinado — tipo, data de assinatura, competência em que a cobrança começa (ou deixa de valer, no distrato),
--     serviços, valor mensal, nº do documento no Clicksign e, no distrato, qual aditivo ele desfaz;
--   • fn_aditivos_creditos: distrato com efeito a partir de uma competência já faturada vira crédito a compensar: meses já faturados × valor mensal e as notas do contrato emitidas desde então;
--     contrato_aditivo_compensar marca como tratado (cancelou a nota, restituiu ou compensou na fatura seguinte);
--   • contrato_implantacoes + fn_implantacoes: implantação é cobrança única (valor, unidades, vencimento, nota). A do contrato (já no cadastro: valor e data de faturamento) e as adicionais por aditivo
--     (cláusula 3.2.1) aparecem juntas, e o status vem do título no Omie (sem título, a vencer, atrasado, pago, cancelado);
--   • contrato_condutor / contrato_indicacoes_mes / fn_indicacoes_contrato: valor por indicação de condutor do contrato (FICI e CNH Digital — varia por contrato) e as quantidades de cada mês,
--     com o valor variável a cobrar (quantidade × valor).
-- Só administrador e analista gravam, pelas funções. Pode ser rodado de novo sem erro.

-- ── Aditivos e distratos ──
create table if not exists public.contrato_aditivos (
  id                 bigint generated always as identity primary key,
  contrato           text not null references public.contratos (numero) on delete cascade,
  tipo               text not null check (tipo in ('inclusao', 'distrato', 'reajuste', 'outro')),
  assinado_em        date,
  competencia_inicio date check (competencia_inicio is null or competencia_inicio = date_trunc('month', competencia_inicio)::date),
  servicos           text,
  valor_mensal       numeric(14, 2),
  documento          text,
  aditivo_ref        bigint references public.contrato_aditivos (id) on delete set null,
  compensado_em      date,
  observacao         text,
  criado_por         uuid default auth.uid(),
  created_at         timestamptz not null default now()
);
create index if not exists ix_contrato_aditivos_contrato on public.contrato_aditivos (contrato);
alter table public.contrato_aditivos enable row level security;
drop policy if exists contrato_aditivos_select on public.contrato_aditivos;
create policy contrato_aditivos_select on public.contrato_aditivos for select to authenticated using ((select public.is_member()));
grant select on public.contrato_aditivos to authenticated;

create or replace function public.contrato_aditivo_salvar(p jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint := nullif(p ->> 'id', '')::bigint; v_tipo text := lower(trim(coalesce(p ->> 'tipo', ''))); v_ini date := nullif(p ->> 'competencia_inicio', '')::date;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para registrar aditivos.' using errcode = '42501'; end if;
  if not exists (select 1 from public.contratos k where k.numero = p ->> 'contrato') then raise exception 'O contrato % não está nos contratos do Omie.', p ->> 'contrato'; end if;
  if v_tipo not in ('inclusao', 'distrato', 'reajuste', 'outro') then raise exception 'Escolha o tipo: inclusão, distrato, reajuste ou outro.'; end if;
  if v_tipo = 'distrato' and v_ini is null then raise exception 'Informe a partir de que competência o distrato vale (mês em que a cobrança deixa de valer).'; end if;
  if v_ini is not null then v_ini := date_trunc('month', v_ini)::date; end if;
  if v_id is null then
    insert into public.contrato_aditivos (contrato, tipo, assinado_em, competencia_inicio, servicos, valor_mensal, documento, aditivo_ref, observacao)
    values (p ->> 'contrato', v_tipo, nullif(p ->> 'assinado_em', '')::date, v_ini, nullif(trim(coalesce(p ->> 'servicos', '')), ''), nullif(p ->> 'valor_mensal', '')::numeric,
            nullif(trim(coalesce(p ->> 'documento', '')), ''), nullif(p ->> 'aditivo_ref', '')::bigint, nullif(trim(coalesce(p ->> 'observacao', '')), ''))
    returning id into v_id;
  else
    update public.contrato_aditivos set tipo = v_tipo, assinado_em = nullif(p ->> 'assinado_em', '')::date, competencia_inicio = v_ini, servicos = nullif(trim(coalesce(p ->> 'servicos', '')), ''),
           valor_mensal = nullif(p ->> 'valor_mensal', '')::numeric, documento = nullif(trim(coalesce(p ->> 'documento', '')), ''), aditivo_ref = nullif(p ->> 'aditivo_ref', '')::bigint,
           observacao = nullif(trim(coalesce(p ->> 'observacao', '')), '')
     where id = v_id and contrato = p ->> 'contrato';
    if not found then raise exception 'Aditivo não encontrado neste contrato.'; end if;
  end if;
  return v_id;
end $$;

create or replace function public.contrato_aditivo_excluir(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para registrar aditivos.' using errcode = '42501'; end if;
  delete from public.contrato_aditivos where id = p_id;
end $$;

create or replace function public.contrato_aditivo_compensar(p_id bigint, p_desfazer boolean default false) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para registrar aditivos.' using errcode = '42501'; end if;
  update public.contrato_aditivos set compensado_em = case when p_desfazer then null else public.hoje() end where id = p_id and tipo = 'distrato';
  if not found then raise exception 'Só o distrato tem crédito a compensar.'; end if;
end $$;

-- Distrato com efeito a partir de uma competência já faturada: o que foi cobrado e precisa ser cancelado, restituído ou compensado.
-- Meses já faturados = da competência do distrato até o mês de hoje (a nota do mês sai no primeiro dia útil); valor mensal = o do distrato ou o do aditivo que ele desfaz.
create or replace function public.fn_aditivos_creditos(p_contrato text default null) returns table (
  aditivo_id bigint, contrato text, competencia_inicio date, servicos text, valor_mensal numeric, meses_faturados int, valor_a_compensar numeric, compensado_em date, notas jsonb)
language sql stable as $$
  select d.id, d.contrato, d.competencia_inicio, coalesce(d.servicos, r.servicos), coalesce(d.valor_mensal, r.valor_mensal),
         m.meses::int, round(coalesce(d.valor_mensal, r.valor_mensal, 0) * m.meses, 2), d.compensado_em,
         coalesce((select jsonb_agg(jsonb_build_object('nota_fiscal', t.nota_fiscal, 'emissao', t.emissao, 'vencimento', t.vencimento, 'valor', t.valor_conta, 'situacao', t.situacao) order by t.emissao)
                     from public.vw_titulos t where t.numero_contrato = d.contrato and not t.cancelado and t.emissao >= d.competencia_inicio), '[]'::jsonb)
    from public.contrato_aditivos d
    left join public.contrato_aditivos r on r.id = d.aditivo_ref
    cross join lateral (select greatest(0, (extract(year from public.hoje())::int - extract(year from d.competencia_inicio)::int) * 12
                                          + extract(month from public.hoje())::int - extract(month from d.competencia_inicio)::int + 1) as meses) m
   where d.tipo = 'distrato' and d.competencia_inicio is not null and (p_contrato is null or d.contrato = p_contrato)
   order by d.compensado_em is not null, d.competencia_inicio desc, d.id desc
$$;

-- ── Implantação (cobrança única) ──
create table if not exists public.contrato_implantacoes (
  id          bigint generated always as identity primary key,
  contrato    text not null references public.contratos (numero) on delete cascade,
  valor       numeric(14, 2) not null check (valor > 0),
  unidades    int check (unidades is null or unidades >= 0),
  vencimento  date,
  nota_fiscal text,
  observacao  text,
  criado_por  uuid default auth.uid(),
  created_at  timestamptz not null default now()
);
create index if not exists ix_contrato_implantacoes_contrato on public.contrato_implantacoes (contrato);
alter table public.contrato_implantacoes enable row level security;
drop policy if exists contrato_implantacoes_select on public.contrato_implantacoes;
create policy contrato_implantacoes_select on public.contrato_implantacoes for select to authenticated using ((select public.is_member()));
grant select on public.contrato_implantacoes to authenticated;

create or replace function public.contrato_implantacao_salvar(p jsonb) returns bigint
language plpgsql security definer set search_path = public as $$
declare v_id bigint := nullif(p ->> 'id', '')::bigint; v_valor numeric := nullif(p ->> 'valor', '')::numeric;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para registrar a implantação.' using errcode = '42501'; end if;
  if not exists (select 1 from public.contratos k where k.numero = p ->> 'contrato') then raise exception 'O contrato % não está nos contratos do Omie.', p ->> 'contrato'; end if;
  if coalesce(v_valor, 0) <= 0 then raise exception 'Informe o valor da implantação.'; end if;
  if v_id is null then
    insert into public.contrato_implantacoes (contrato, valor, unidades, vencimento, nota_fiscal, observacao)
    values (p ->> 'contrato', v_valor, nullif(p ->> 'unidades', '')::int, nullif(p ->> 'vencimento', '')::date, nullif(trim(coalesce(p ->> 'nota_fiscal', '')), ''), nullif(trim(coalesce(p ->> 'observacao', '')), ''))
    returning id into v_id;
  else
    update public.contrato_implantacoes set valor = v_valor, unidades = nullif(p ->> 'unidades', '')::int, vencimento = nullif(p ->> 'vencimento', '')::date,
           nota_fiscal = nullif(trim(coalesce(p ->> 'nota_fiscal', '')), ''), observacao = nullif(trim(coalesce(p ->> 'observacao', '')), '')
     where id = v_id and contrato = p ->> 'contrato';
    if not found then raise exception 'Implantação não encontrada neste contrato.'; end if;
  end if;
  return v_id;
end $$;

create or replace function public.contrato_implantacao_excluir(p_id bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para registrar a implantação.' using errcode = '42501'; end if;
  delete from public.contrato_implantacoes where id = p_id;
end $$;

-- Status da implantação a partir do título do Omie: pela nota fiscal informada ou, sem nota, pelo mesmo contrato e valor (o de vencimento mais próximo).
drop function if exists public.fn_implantacoes(text);
create or replace function public.fn_implantacoes(p_contrato text default null) returns table (
  id bigint, contrato text, valor numeric, unidades int, vencimento date, nota_fiscal text, observacao text, origem text,
  titulo_nf text, titulo_vencimento date, titulo_situacao text, status text, dias_atraso int)
language sql stable as $$
  select i.id, i.contrato, i.valor, i.unidades, i.vencimento, i.nota_fiscal, i.observacao, i.origem,
         t.nota_fiscal, t.vencimento, t.situacao,
         case when t.id_omie is null then 'sem_titulo' when t.cancelado then 'cancelado' when t.pago then 'pago'
              when t.vencido then 'atrasado' else 'a_vencer' end,
         case when t.id_omie is not null and t.vencido then t.dias_vencidos end
    from (select null::bigint as id, k.numero as contrato, k.implantacao_valor as valor, null::int as unidades, k.implantacao_faturar_em as vencimento, null::text as nota_fiscal,
                 'Implantação do contrato (cadastro do contrato)'::text as observacao, 'contrato'::text as origem
            from public.contratos k where coalesce(k.implantacao_valor, 0) > 0
          union all
          select a.id, a.contrato, a.valor, a.unidades, a.vencimento, a.nota_fiscal, a.observacao, 'aditivo' from public.contrato_implantacoes a) i
    left join lateral (
      select v.* from public.vw_titulos v
       where (i.nota_fiscal is not null and v.nota_fiscal = i.nota_fiscal)
          or (i.nota_fiscal is null and v.numero_contrato = i.contrato and abs(v.valor_conta - i.valor) < 0.01)
       order by abs(coalesce(v.vencimento, i.vencimento, public.hoje()) - coalesce(i.vencimento, v.vencimento, public.hoje())), v.vencimento desc
       limit 1) t on true
   where p_contrato is null or i.contrato = p_contrato
   order by i.vencimento desc nulls last, i.id desc
$$;

-- ── Indicação de condutor (valor variável, por contrato) ──
create table if not exists public.contrato_condutor (
  contrato   text primary key references public.contratos (numero) on delete cascade,
  fici_valor numeric(10, 2) not null default 25.00 check (fici_valor >= 0),
  cnh_valor  numeric(10, 2) not null default 5.90 check (cnh_valor >= 0),
  updated_at timestamptz not null default now()
);
create table if not exists public.contrato_indicacoes_mes (
  contrato    text not null references public.contratos (numero) on delete cascade,
  competencia date not null check (competencia = date_trunc('month', competencia)::date),
  fici_qtd    int not null default 0 check (fici_qtd >= 0),
  cnh_qtd     int not null default 0 check (cnh_qtd >= 0),
  updated_at  timestamptz not null default now(),
  primary key (contrato, competencia)
);
alter table public.contrato_condutor enable row level security;
alter table public.contrato_indicacoes_mes enable row level security;
drop policy if exists contrato_condutor_select on public.contrato_condutor;
create policy contrato_condutor_select on public.contrato_condutor for select to authenticated using ((select public.is_member()));
drop policy if exists contrato_indicacoes_mes_select on public.contrato_indicacoes_mes;
create policy contrato_indicacoes_mes_select on public.contrato_indicacoes_mes for select to authenticated using ((select public.is_member()));
grant select on public.contrato_condutor, public.contrato_indicacoes_mes to authenticated;

create or replace function public.contrato_condutor_salvar(p_contrato text, p_fici numeric, p_cnh numeric) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para alterar o contrato.' using errcode = '42501'; end if;
  if not exists (select 1 from public.contratos k where k.numero = p_contrato) then raise exception 'O contrato % não está nos contratos do Omie.', p_contrato; end if;
  if coalesce(p_fici, -1) < 0 or coalesce(p_cnh, -1) < 0 then raise exception 'Informe os valores por indicação (pode ser zero).'; end if;
  insert into public.contrato_condutor (contrato, fici_valor, cnh_valor) values (p_contrato, p_fici, p_cnh)
  on conflict (contrato) do update set fici_valor = excluded.fici_valor, cnh_valor = excluded.cnh_valor, updated_at = now();
end $$;

create or replace function public.contrato_indicacoes_registrar(p_contrato text, p_competencia date, p_fici int, p_cnh int) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para alterar o contrato.' using errcode = '42501'; end if;
  if not exists (select 1 from public.contratos k where k.numero = p_contrato) then raise exception 'O contrato % não está nos contratos do Omie.', p_contrato; end if;
  if coalesce(p_fici, -1) < 0 or coalesce(p_cnh, -1) < 0 then raise exception 'Informe as quantidades de indicações (pode ser zero).'; end if;
  insert into public.contrato_indicacoes_mes (contrato, competencia, fici_qtd, cnh_qtd) values (p_contrato, date_trunc('month', p_competencia)::date, p_fici, p_cnh)
  on conflict (contrato, competencia) do update set fici_qtd = excluded.fici_qtd, cnh_qtd = excluded.cnh_qtd, updated_at = now();
end $$;

-- Meses com indicações do contrato e o valor variável a cobrar (quantidade × valor por indicação do contrato; sem cadastro vale 25,00 o FICI e 5,90 a CNH Digital).
create or replace function public.fn_indicacoes_contrato(p_contrato text) returns table (
  competencia date, fici_qtd int, cnh_qtd int, fici_valor numeric, cnh_valor numeric, total numeric)
language sql stable as $$
  select m.competencia, m.fici_qtd, m.cnh_qtd, coalesce(c.fici_valor, 25.00), coalesce(c.cnh_valor, 5.90),
         round(m.fici_qtd * coalesce(c.fici_valor, 25.00) + m.cnh_qtd * coalesce(c.cnh_valor, 5.90), 2)
    from public.contrato_indicacoes_mes m left join public.contrato_condutor c on c.contrato = m.contrato
   where m.contrato = p_contrato
   order by m.competencia desc
$$;

grant execute on function public.contrato_aditivo_salvar(jsonb), public.contrato_aditivo_excluir(bigint), public.contrato_aditivo_compensar(bigint, boolean),
  public.fn_aditivos_creditos(text), public.contrato_implantacao_salvar(jsonb), public.contrato_implantacao_excluir(bigint), public.fn_implantacoes(text),
  public.contrato_condutor_salvar(text, numeric, numeric), public.contrato_indicacoes_registrar(text, date, int, int), public.fn_indicacoes_contrato(text) to authenticated;

notify pgrst, 'reload schema';
select public.registrar_versao(130, 'aditivos_implantacao_e_indicacoes_do_contrato');

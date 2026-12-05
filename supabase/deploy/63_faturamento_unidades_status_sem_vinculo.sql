-- ProFin — atualização 0063 (faturamento: ativar/suspender/desativar unidades, “sem contrato do Omie” concluído, contratos com ativos e suspensos, consulta de implantação). Para bancos que JÁ rodaram 0062. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0063 — Faturamento: ativar / suspender / desativar unidades e marcar “sem contrato do Omie” como concluído.
--  • fat_unidade_definir_status: muda o status de TODOS os itens da unidade (ATIVO · SUSPENSO · INATIVO) de uma vez; cada item registra o histórico do contratado.
--    A aba Unidades passa a listar também as unidades inativas (até a limpeza de inativos), para dar para reativá-las.
--  • fat_unidade_sem_vinculo: unidade que realmente não tem contrato do Omie é marcada como concluída (fat_unidade_sem_contrato_definir) e deixa de ser pendência:
--    situação “sem_vinculo” na lista de vínculos e sem o alerta sem_contrato nas exceções. Voltar a vincular a um contrato basta; a marca só vale enquanto a unidade não tem contrato.
--  • Contratos e serviços passam a mostrar ativos E suspensos (fn_fat_contrato_totais e fn_fat_contrato_servicos contam também os itens suspensos; o suspenso não cobra, mas aparece e pode ser editado).
--  • Consulta para contrato que nunca teve faturamento: o serviço faturado é de implantação? (fat_contrato_consulta, fn_fat_contratos_nunca_faturaram).
-- Pode ser rodado de novo sem erro.

create table if not exists public.fat_unidade_sem_vinculo (
  cod_empresa int not null,
  cod_unidade int not null,
  marcado_em  timestamptz not null default now(),
  marcado_por uuid,
  nota        text,
  primary key (cod_empresa, cod_unidade)
);
alter table public.fat_unidade_sem_vinculo enable row level security;
drop policy if exists fat_unidade_sem_vinculo_select on public.fat_unidade_sem_vinculo;
create policy fat_unidade_sem_vinculo_select on public.fat_unidade_sem_vinculo for select to authenticated using ((select public.is_member()));

-- Marca (ou desmarca) as unidades que realmente não têm contrato do Omie.
create or replace function public.fat_unidade_sem_contrato_definir(p_unidades jsonb, p_sem boolean, p_nota text default null) returns int
language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para corrigir o cadastro do faturamento.' using errcode = '42501'; end if;
  if p_unidades is null or jsonb_typeof(p_unidades) <> 'array' or jsonb_array_length(p_unidades) = 0 then raise exception 'Escolha ao menos uma unidade.'; end if;
  if p_sem then
    insert into public.fat_unidade_sem_vinculo (cod_empresa, cod_unidade, marcado_por, nota)
    select distinct u.cod_empresa, u.cod_unidade, auth.uid(), nullif(trim(coalesce(p_nota, '')), '')
      from jsonb_to_recordset(p_unidades) as u(cod_empresa int, cod_unidade int) where u.cod_empresa is not null and u.cod_unidade is not null
    on conflict (cod_empresa, cod_unidade) do update set marcado_em = now(), marcado_por = excluded.marcado_por, nota = coalesce(excluded.nota, public.fat_unidade_sem_vinculo.nota);
  else
    delete from public.fat_unidade_sem_vinculo s using jsonb_to_recordset(p_unidades) as u(cod_empresa int, cod_unidade int) where s.cod_empresa = u.cod_empresa and s.cod_unidade = u.cod_unidade;
  end if;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- Ativa, suspende ou desativa as unidades: muda o status de todos os itens (ATIVO · SUSPENSO · INATIVO) para o escolhido. Devolve {unidades, itens}.
create or replace function public.fat_unidade_definir_status(p_unidades jsonb, p_status text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_n int := 0; v_u int; r record;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para corrigir o cadastro do faturamento.' using errcode = '42501'; end if;
  if p_status not in ('ATIVO', 'SUSPENSO', 'INATIVO') then raise exception 'Status inválido: use ATIVO, SUSPENSO ou INATIVO.'; end if;
  if p_unidades is null or jsonb_typeof(p_unidades) <> 'array' or jsonb_array_length(p_unidades) = 0 then raise exception 'Escolha ao menos uma unidade.'; end if;
  select count(*) into v_u from jsonb_to_recordset(p_unidades) as u(cod_empresa int, cod_unidade int);
  for r in
    select i.id from public.fat_itens i
      join jsonb_to_recordset(p_unidades) as u(cod_empresa int, cod_unidade int) on u.cod_empresa = i.cod_empresa and u.cod_unidade = i.cod_unidade
     where i.status in ('ATIVO', 'SUSPENSO', 'INATIVO') and i.status <> p_status
     order by i.id
  loop
    perform public.fat_atualizar_item(r.id, jsonb_build_object('status', p_status));
    v_n := v_n + 1;
  end loop;
  return jsonb_build_object('unidades', v_u, 'itens', v_n);
end $$;

-- Unidades (aba Unidades): ativas, suspensas e INATIVAS (para reativar) e as novas operacionais do consolidado.
drop function if exists public.fn_fat_unidades(date);
create or replace function public.fn_fat_unidades(p_competencia date) returns table (
  cod_empresa int, cod_unidade int, empresa text, unidade text, usada_para text, nova boolean, itens_ativos int, itens_suspensos int, itens_inativos int, placas int, contratos text[], servicos text, sem_vinculo boolean)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  it as (
    select i.cod_empresa, i.cod_unidade, max(i.empresa) as empresa, max(i.unidade) as unidade,
           (count(*) filter (where i.status = 'ATIVO'))::int as itens_ativos, (count(*) filter (where i.status = 'SUSPENSO'))::int as itens_suspensos, (count(*) filter (where i.status = 'INATIVO'))::int as itens_inativos,
           array_remove(array_agg(distinct i.contrato), null) as contratos,
           string_agg(distinct i.codigo_produto, ', ') filter (where i.status in ('ATIVO', 'SUSPENSO')) as servicos
      from public.fat_itens i where i.status in ('ATIVO', 'SUSPENSO', 'INATIVO') group by i.cod_empresa, i.cod_unidade),
  lk as (select l.cod_empresa, l.cod_unidade, array_agg(l.contrato order by l.contrato) as contratos from public.fat_unidade_contrato l group by l.cod_empresa, l.cod_unidade),
  novas as (
    select u.cod_empresa, u.cod_unidade, u.empresa, u.unidade from public.fat_uso u
     where u.competencia = (select comp from c) and u.usada_para = 'OPERACIONAL' and coalesce(u.placas, 0) > 0
       and not exists (select 1 from public.fat_itens i where i.cod_empresa = u.cod_empresa and i.cod_unidade = u.cod_unidade)),
  base as (
    select it.cod_empresa, it.cod_unidade, it.empresa, it.unidade, false as nova, it.itens_ativos, it.itens_suspensos, it.itens_inativos, it.contratos, it.servicos from it
    union all
    select n.cod_empresa, n.cod_unidade, n.empresa, n.unidade, true, 0, 0, 0, '{}'::text[], null::text from novas n)
  select b.cod_empresa, b.cod_unidade, b.empresa, b.unidade, us.usada_para, b.nova, b.itens_ativos, b.itens_suspensos, b.itens_inativos, coalesce(us.placas, 0)::int,
         coalesce((select array_agg(distinct x order by x) from unnest(array_remove(b.contratos || coalesce(lk.contratos, '{}'::text[]), null)) x), '{}'::text[]), b.servicos,
         (sv.cod_unidade is not null)
    from base b
    left join lk on lk.cod_empresa = b.cod_empresa and lk.cod_unidade = b.cod_unidade
    left join public.fat_unidade_sem_vinculo sv on sv.cod_empresa = b.cod_empresa and sv.cod_unidade = b.cod_unidade
    left join public.fat_uso us on us.competencia = (select comp from c) and us.cod_empresa = b.cod_empresa and us.cod_unidade = b.cod_unidade
   order by b.empresa, b.unidade, b.cod_empresa, b.cod_unidade
$$;

drop function if exists public.fn_fat_contrato_totais(date);
create or replace function public.fn_fat_contrato_totais(p_competencia date) returns table (
  contrato text, unidades int, placas int, servicos int, itens_ativos int, itens_total int, itens_suspensos int, unidades_suspensas int)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  u as (
    select i.contrato, i.cod_empresa, i.cod_unidade from public.fat_itens i where i.status = 'ATIVO' and i.contrato is not null
    union select l.contrato, l.cod_empresa, l.cod_unidade from public.fat_unidade_contrato l),
  up as (
    select u.contrato, count(*)::int as unidades, coalesce(sum(us.placas), 0)::int as placas
      from u left join public.fat_uso us on us.competencia = (select comp from c) and us.cod_empresa = u.cod_empresa and us.cod_unidade = u.cod_unidade
     group by u.contrato),
  us_ as (select i.contrato, count(distinct (i.cod_empresa, i.cod_unidade))::int as unidades_suspensas from public.fat_itens i where i.status = 'SUSPENSO' and i.contrato is not null group by i.contrato),
  it as (
    select i.contrato, count(*) filter (where i.status = 'SUSPENSO')::int as itens_suspensos, count(*) filter (where i.status = 'ATIVO')::int as itens_ativos, count(*)::int as itens_total,
           count(distinct i.codigo_produto) filter (where i.status in ('ATIVO', 'SUSPENSO'))::int as servicos
      from public.fat_itens i where i.contrato is not null group by i.contrato),
  ct as (select i.contrato from public.fat_itens i where i.contrato is not null union select l.contrato from public.fat_unidade_contrato l)
  select ct.contrato, coalesce(up.unidades, 0), coalesce(up.placas, 0), coalesce(it.servicos, 0), coalesce(it.itens_ativos, 0), coalesce(it.itens_total, 0), coalesce(it.itens_suspensos, 0), coalesce(us_.unidades_suspensas, 0)
    from ct left join it on it.contrato = ct.contrato left join up on up.contrato = ct.contrato left join us_ on us_.contrato = ct.contrato
   order by ct.contrato
$$;

drop function if exists public.fn_fat_contrato_servicos(date, text);
create or replace function public.fn_fat_contrato_servicos(p_competencia date, p_contrato text) returns table (
  codigo_produto text, produto text, modo text, itens_ativos int, itens_suspensos int, itens_total int, unidades int, placas int, soma_grupo boolean,
  preco jsonb, faixa text, valor numeric, memoria text)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  its as (select i.* from public.fat_itens i where i.contrato = p_contrato),
  uni as (
    select a.codigo_produto,
           count(*)::int as unidades,
           coalesce(sum(case when a.codigo_produto = 'SRV00028' then coalesce(us.multas_placas, us.placas)
                             when a.codigo_produto in ('SRV00029', 'SRV00030', 'SRV00031') then coalesce(us.multas_indicacoes, 0)
                             else us.placas end), 0)::int as placas
      from (select distinct codigo_produto, cod_empresa, cod_unidade from its where status = 'ATIVO') a
      left join public.fat_uso us on us.competencia = (select comp from c) and us.cod_empresa = a.cod_empresa and us.cod_unidade = a.cod_unidade
     group by a.codigo_produto),
  ref as (
    select distinct on (i.codigo_produto) i.*
      from its i where i.status in ('ATIVO', 'SUSPENSO')
     order by i.codigo_produto, (i.status <> 'ATIVO'), (i.fx1_valor is null and i.valor_fixo is null and i.placa_fixo is null and i.kit_valor is null), i.id),
  val as (
    select l.codigo_produto, sum(l.valor_final) filter (where l.cobra) as valor
      from public.vw_fat_linhas l where l.competencia = (select comp from c) and l.contrato = p_contrato group by l.codigo_produto),
  lr as (
    select distinct on (l.codigo_produto) l.codigo_produto, l.faixa, l.memoria
      from public.vw_fat_linhas l join ref r on r.id = l.item_id where l.competencia = (select comp from c) order by l.codigo_produto)
  select g.codigo_produto, max(g.produto), (array_agg(g.modo order by (g.status <> 'ATIVO'), g.id) filter (where g.status in ('ATIVO', 'SUSPENSO')))[1],
         (count(*) filter (where g.status = 'ATIVO'))::int, (count(*) filter (where g.status = 'SUSPENSO'))::int, count(*)::int, coalesce(max(uni.unidades), 0), coalesce(max(uni.placas), 0),
         coalesce(bool_or(g.soma_grupo) filter (where g.status = 'ATIVO'), false),
         max(jsonb_build_object('valor_fixo', ref.valor_fixo, 'placa_fixo', ref.placa_fixo, 'kit_valor', ref.kit_valor, 'kit_qtd', ref.kit_qtd,
                                'fx1_qtd', ref.fx1_qtd, 'fx1_valor', ref.fx1_valor, 'fx2_qtd', ref.fx2_qtd, 'fx2_valor', ref.fx2_valor, 'fx3_qtd', ref.fx3_qtd, 'fx3_valor', ref.fx3_valor,
                                'fx4_qtd', ref.fx4_qtd, 'fx4_valor', ref.fx4_valor, 'fx5_qtd', ref.fx5_qtd, 'fx5_valor', ref.fx5_valor, 'faixa_modo', ref.faixa_modo, 'desconto_pct', ref.desconto_pct,
                                'desconto_inicio', ref.desconto_inicio, 'desconto_fim', ref.desconto_fim)::text)::jsonb,
         max(lr.faixa), max(val.valor), max(lr.memoria)
    from its g
    left join uni on uni.codigo_produto is not distinct from g.codigo_produto
    left join ref on ref.codigo_produto is not distinct from g.codigo_produto
    left join val on val.codigo_produto is not distinct from g.codigo_produto
    left join lr  on lr.codigo_produto is not distinct from g.codigo_produto
   group by g.codigo_produto
   order by g.codigo_produto
$$;

-- Consulta “o serviço faturado é de implantação?” para contrato que nunca teve faturamento.
-- Nunca faturou = tem item ATIVO e nenhuma evidência de cobrança anterior: nenhum título do Omie com o nº do contrato emitido antes do mês, nenhuma linha
-- do histórico da planilha (fat_hist) com valor e nenhum ciclo anterior calculado no ProFin com valor cobrado. A resposta (Sim/Não e uma nota) fica por contrato.
create table if not exists public.fat_contrato_consulta (
  contrato           text primary key,
  implantacao        boolean,
  nota               text,
  competencia        date,
  respondido_por     uuid,
  respondido_por_nome text,
  respondido_em      timestamptz
);
alter table public.fat_contrato_consulta enable row level security;
drop policy if exists fat_contrato_consulta_select on public.fat_contrato_consulta;
create policy fat_contrato_consulta_select on public.fat_contrato_consulta for select to authenticated using ((select public.is_member()));

create or replace function public.fat_contrato_implantacao_definir(p_competencia date, p_contrato text, p_implantacao boolean, p_nota text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_nome text;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para responder a consulta do contrato.' using errcode = '42501'; end if;
  if nullif(trim(coalesce(p_contrato, '')), '') is null then raise exception 'Informe o contrato.'; end if;
  select coalesce(nome, email) into v_nome from public.profiles where id = auth.uid();
  insert into public.fat_contrato_consulta (contrato, implantacao, nota, competencia, respondido_por, respondido_por_nome, respondido_em)
  values (trim(p_contrato), p_implantacao, nullif(trim(coalesce(p_nota, '')), ''), date_trunc('month', p_competencia)::date, auth.uid(), v_nome, case when p_implantacao is null then null else now() end)
  on conflict (contrato) do update set implantacao = excluded.implantacao, nota = excluded.nota, competencia = excluded.competencia, respondido_por = excluded.respondido_por,
    respondido_por_nome = excluded.respondido_por_nome, respondido_em = excluded.respondido_em;
end $$;

create or replace function public.fn_fat_contratos_nunca_faturaram(p_competencia date) returns table (
  contrato text, servicos text, implantacao boolean, nota text, respondido_por text, respondido_em timestamptz)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  alvo as (
    select i.contrato, string_agg(distinct i.codigo_produto || coalesce(' ' || i.produto, ''), ', ') as servicos
      from public.fat_itens i where i.status = 'ATIVO' and i.contrato is not null group by i.contrato)
  select a.contrato, a.servicos, q.implantacao, q.nota, q.respondido_por_nome, q.respondido_em
    from alvo a
    left join public.fat_contrato_consulta q on q.contrato = a.contrato
   where not exists (select 1 from public.titulos t where t.numero_contrato = a.contrato and t.emissao < (select comp from c))
     and not exists (select 1 from public.fat_hist h where h.contrato = a.contrato and coalesce(h.valor_total, 0) > 0 and h.competencia < (select comp from c))
     and not exists (select 1 from public.fat_linhas l where l.contrato = a.contrato and l.competencia < (select comp from c) and l.cobra and coalesce(l.valor_calc, 0) > 0)
   order by a.contrato
$$;

create or replace function public.fn_fat_empresas(p_competencia date) returns table (
  cod_empresa int, empresa text, unidades int, itens_ativos int, placas int, contratos text[], omie jsonb)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  und as (select u.* from public.fn_fat_unidades(p_competencia) u where u.itens_ativos + u.itens_suspensos > 0 or u.nova),
  emp as (
    select u.cod_empresa, max(u.empresa) as empresa, count(*)::int as unidades, sum(u.itens_ativos)::int as itens_ativos, sum(u.placas)::int as placas
      from und u group by u.cod_empresa
    union
    select o.cod_empresa, (select max(i.empresa) from public.fat_itens i where i.cod_empresa = o.cod_empresa), 0, 0, 0
      from public.fat_empresa_omie o where not exists (select 1 from und x where x.cod_empresa = o.cod_empresa) group by o.cod_empresa)
  select e.cod_empresa, e.empresa, e.unidades, e.itens_ativos, e.placas, coalesce((select array_agg(distinct x order by x) from und u2 cross join lateral unnest(u2.contratos) x where u2.cod_empresa = e.cod_empresa), '{}'::text[]),
         coalesce((select jsonb_agg(jsonb_build_object('codigo_omie', o.codigo_omie, 'cnpj', coalesce(k.cnpj, o.cnpj), 'cliente', coalesce(cl.nome_fantasia, cl.razao_social), 'situacao', k.situacao, 'observacao', o.observacao) order by o.codigo_omie)
                     from public.fat_empresa_omie o left join public.contratos k on k.numero = o.codigo_omie left join public.clientes cl on cl.cnpj = coalesce(k.cnpj, o.cnpj) where o.cod_empresa = e.cod_empresa), '[]'::jsonb)
    from emp e
   order by e.empresa, e.cod_empresa
$$;

create or replace function public.fn_fat_unidades_contrato(p_competencia date) returns table (
  cod_empresa int, cod_unidade int, empresa text, unidade text, usada_para text, nova boolean, itens_ativos int, placas int, contratos text[], situacao text, sugestao text, sugestao_motivo text)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  ativos as (
    select i.cod_empresa, i.cod_unidade, max(i.empresa) as empresa, max(i.unidade) as unidade, count(*)::int as itens_ativos,
           array_remove(array_agg(distinct i.contrato), null) as contratos,
           bool_or(i.contrato is null) as algum_sem
      from public.fat_itens i where i.status = 'ATIVO' group by i.cod_empresa, i.cod_unidade),
  -- unidades do consolidado do mês que ainda não existem no cadastro (nenhum item)
  novas as (
    select u.cod_empresa, u.cod_unidade, u.empresa, u.unidade
      from public.fat_uso u
     where u.competencia = (select comp from c) and not exists (select 1 from public.fat_itens i where i.cod_empresa = u.cod_empresa and i.cod_unidade = u.cod_unidade)),
  base as (
    select a.cod_empresa, a.cod_unidade, a.empresa, a.unidade, false as nova, a.itens_ativos, a.contratos, a.algum_sem from ativos a
    union all
    select n.cod_empresa, n.cod_unidade, n.empresa, n.unidade, true, 0, '{}'::text[], true from novas n),
  lk as (select l.cod_empresa, l.cod_unidade, array_agg(l.contrato order by l.contrato) as contratos from public.fat_unidade_contrato l group by l.cod_empresa, l.cod_unidade),
  und as (
    select b.cod_empresa, b.cod_unidade, b.empresa, b.unidade, b.nova, b.itens_ativos,
           (select array_agg(distinct x order by x) from unnest(array_remove(b.contratos || coalesce(lk.contratos, '{}'::text[]), null)) x) as contratos,
           (case when b.nova then lk.contratos is null else b.algum_sem end) as algum_sem
      from base b left join lk on lk.cod_empresa = b.cod_empresa and lk.cod_unidade = b.cod_unidade),
  -- contrato ATIVO mais usado nas outras unidades da mesma empresa: contado UMA vez por empresa e contrato (antes era uma varredura por unidade)
  emp_ctr as (
    select x.cod_empresa, x.contrato, count(distinct x.cod_unidade) as qtd
      from (select i.contrato, i.cod_empresa, i.cod_unidade from public.fat_itens i where i.status = 'ATIVO' and i.contrato is not null
            union select l.contrato, l.cod_empresa, l.cod_unidade from public.fat_unidade_contrato l) x
      join public.contratos k on k.numero = x.contrato and k.situacao = 'Ativo'
     group by x.cod_empresa, x.contrato),
  viz as (
    select distinct on (u.cod_empresa, u.cod_unidade) u.cod_empresa, u.cod_unidade, e.contrato, e.qtd
      from und u
      join emp_ctr e on e.cod_empresa = u.cod_empresa and not (e.contrato = any (coalesce(u.contratos, '{}'::text[])))
     where u.algum_sem
     order by u.cod_empresa, u.cod_unidade, e.qtd desc, e.contrato),
  -- contrato ATIVO do Omie cujo cliente tem o mesmo nome da empresa (só quando é único): os nomes são normalizados uma vez só, por empresa e por contrato
  cn as materialized (
    select k.numero, public.fat_norm(cl.nome_fantasia) as nf, public.fat_norm(cl.razao_social) as rs
      from public.contratos k join public.clientes cl on cl.cnpj = k.cnpj where k.situacao = 'Ativo'),
  en as materialized (select u.cod_empresa, public.fat_norm(max(u.empresa)) as e from und u where u.algum_sem group by u.cod_empresa),
  nome_emp as (
    select en.cod_empresa, (array_agg(cn.numero order by cn.numero))[1] as contrato, count(*) as qtd
      from en join cn on length(en.e) >= 5 and (cn.nf = en.e or cn.rs = en.e or (length(cn.nf) >= 5 and starts_with(en.e, cn.nf)))
     group by en.cod_empresa),
  nome as (select u.cod_empresa, u.cod_unidade, ne.contrato, ne.qtd from und u join nome_emp ne on ne.cod_empresa = u.cod_empresa where u.algum_sem)
  select u.cod_empresa, u.cod_unidade, u.empresa, u.unidade, us.usada_para, u.nova, u.itens_ativos, coalesce(us.placas, 0)::int, coalesce(u.contratos, '{}'::text[]),
         case when u.algum_sem and sv.cod_unidade is not null then 'sem_vinculo'
              when u.algum_sem then 'sem_contrato'
              when exists (select 1 from unnest(u.contratos) x where not exists (select 1 from public.contratos k where k.numero = x)) then 'inexistente'
              when exists (select 1 from unnest(u.contratos) x join public.contratos k on k.numero = x where k.situacao <> 'Ativo') then 'nao_ativo'
              when cardinality(u.contratos) > 1 then 'varios' else 'ok' end,
         case when viz.contrato is not null then viz.contrato when nome.qtd = 1 then nome.contrato end,
         case when viz.contrato is not null then 'Contrato de ' || viz.qtd || ' outra(s) unidade(s) da empresa' when nome.qtd = 1 then 'Nome do cliente no Omie igual ao da empresa' end
    from und u
    left join public.fat_uso us on us.competencia = (select comp from c) and us.cod_empresa = u.cod_empresa and us.cod_unidade = u.cod_unidade
    left join viz on viz.cod_empresa = u.cod_empresa and viz.cod_unidade = u.cod_unidade
    left join nome on nome.cod_empresa = u.cod_empresa and nome.cod_unidade = u.cod_unidade
    left join public.fat_unidade_sem_vinculo sv on sv.cod_empresa = u.cod_empresa and sv.cod_unidade = u.cod_unidade
   order by u.empresa, u.unidade, u.cod_empresa, u.cod_unidade
$$;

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
       and not exists (select 1 from public.fat_unidade_sem_vinculo sv where sv.cod_empresa = i.cod_empresa and sv.cod_unidade = i.cod_unidade)
    union all select 'contrato_inexistente', 'alerta', i.contrato, i.empresa, i.unidade, i.id, 'Contrato ' || i.contrato || ' não existe nos contratos importados do Omie' from it i
     where i.status = 'ATIVO' and i.contrato is not null and not exists (select 1 from public.contratos k where k.numero = i.contrato)
    union all select 'contrato_nao_ativo', 'info', i.contrato, i.empresa, i.unidade, i.id, 'Item ativo em contrato ' || lower(k.situacao) || ' no Omie' from it i join public.contratos k on k.numero = i.contrato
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
    -- vínculo com o relatório de serviços do Omie (contratos importados): o contrato ativo precisa ter item ativo no cadastro, e o item ativo precisa de contrato ativo
    union all select 'contrato_sem_item_ativo', 'alerta', k.numero, coalesce(cl.nome_fantasia, cl.razao_social), k.numero, null::bigint,
           'Contrato ativo no Omie (R$ ' || public.fat_brl(k.valor_mensal) || ') sem nenhum item ativo no cadastro: cadastre os serviços ou confira se o contrato deve continuar ativo'
      from public.contratos k left join public.clientes cl on cl.cnpj = k.cnpj
     where k.situacao = 'Ativo' and not exists (select 1 from public.fat_itens i where i.contrato = k.numero and i.status = 'ATIVO')
    union all select 'manual_pendente', 'alerta', l.contrato, l.empresa, l.unidade, l.item_id, 'Linha manual (' || coalesce(l.projeto_omie, l.modo) || ') sem valor no ciclo; referência calculada R$ ' || public.fat_brl(l.valor_calc)
      from public.vw_fat_linhas l, c where l.competencia = c.comp and l.pendente_manual
         and not exists (select 1 from public.anuais_contratos an where an.contrato = l.contrato and an.situacao = 'Ativo' and not (extract(month from c.comp)::int = any(an.meses_faturamento))))
  select e.tipo || ':' || coalesce(e.item_id::text, e.empresa || '/' || e.unidade), e.tipo, e.sev, e.contrato, e.empresa, e.unidade, e.item_id, e.detalhe,
         (r.chave is not null), r.status, r.nota
    from ex e left join public.fat_revisoes r on r.competencia = (select comp from c) and r.chave = e.tipo || ':' || coalesce(e.item_id::text, e.empresa || '/' || e.unidade)
   -- ordem total: a leitura em páginas de 1.000 linhas (limite do PostgREST) não pode repetir nem pular exceções
   order by e.tipo, 1, e.detalhe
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
revoke execute on function public.casos_titulos_trg() from authenticated;

notify pgrst, 'reload schema';

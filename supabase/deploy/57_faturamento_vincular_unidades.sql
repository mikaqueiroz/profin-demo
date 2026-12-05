-- ProFin — atualização 0057 (faturamento: vincular unidades aos contratos do Omie, inclusive as novas do consolidado). Para bancos que JÁ rodaram 0056. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0057 — Faturamento: vincular as unidades aos contratos do Omie (em lote), inclusive as unidades novas que vieram só pelo consolidado.
-- Toda unidade com item ativo precisa estar em um contrato ATIVO do relatório de serviços do Omie. A unidade nova do consolidado ainda não tem item
-- (serviço) cadastrado, então o vínculo unidade → contrato também fica guardado à parte (fat_unidade_contrato) e serve de contrato padrão quando os serviços
-- dela forem cadastrados. Esta migração entrega:
--   fat_unidade_contrato      vínculo unidade → contrato (uma linha por unidade)
--   fn_fat_unidades_contrato  uma unidade por linha: as que têm item ativo e as novas do consolidado do mês; placas, contratos, situação do vínculo
--                             (sem_contrato · inexistente · nao_ativo · varios · ok) e SUGESTÃO de contrato (outras unidades da empresa ou nome do cliente no Omie)
--   fn_fat_contratos_omie     contratos importados do Omie (cliente, situação, valor, unidades) para escolher o destino
--   fn_fat_contrato_unidades  unidades de um contrato (com item ou só vinculadas), com placas e valor
--   fat_vincular_unidades     grava o contrato nas unidades escolhidas (vínculo + itens), com histórico do cadastro
--   fn_fat_contrato_totais    passa a contar também as unidades só vinculadas
-- Pode ser rodado de novo sem erro.

create table if not exists public.fat_unidade_contrato (
  cod_empresa  int  not null,
  cod_unidade  int  not null,
  contrato     text not null,
  vinculado_em timestamptz not null default now(),
  vinculado_por uuid,
  primary key (cod_empresa, cod_unidade)
);
create index if not exists fat_unidade_contrato_contrato_idx on public.fat_unidade_contrato (contrato);
alter table public.fat_unidade_contrato enable row level security;
drop policy if exists fat_unidade_contrato_select on public.fat_unidade_contrato;
create policy fat_unidade_contrato_select on public.fat_unidade_contrato for select to authenticated using ((select public.is_member()));

-- Item novo sem contrato herda o contrato vinculado à unidade
create or replace function public.fat_itens_contrato_padrao_trg() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.contrato is null then
    select l.contrato into new.contrato from public.fat_unidade_contrato l where l.cod_empresa = new.cod_empresa and l.cod_unidade = new.cod_unidade;
  end if;
  return new;
end $$;
drop trigger if exists trg_fat_itens_contrato_padrao on public.fat_itens;
create trigger trg_fat_itens_contrato_padrao before insert on public.fat_itens for each row execute function public.fat_itens_contrato_padrao_trg();

create or replace function public.fat_norm(p text) returns text language sql immutable as $$
  select trim(regexp_replace(translate(lower(coalesce(p, '')), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc'), '[^a-z0-9]+', ' ', 'g'))
$$;

create or replace function public.fn_fat_contratos_omie() returns table (
  numero text, cliente text, cnpj text, situacao text, valor_mensal numeric, unidades int)
language sql stable as $$
  select k.numero, coalesce(cl.nome_fantasia, cl.razao_social), k.cnpj, k.situacao, k.valor_mensal,
         (select count(*)::int from (
            select i.cod_empresa, i.cod_unidade from public.fat_itens i where i.contrato = k.numero and i.status = 'ATIVO'
            union select l.cod_empresa, l.cod_unidade from public.fat_unidade_contrato l where l.contrato = k.numero) x)
    from public.contratos k left join public.clientes cl on cl.cnpj = k.cnpj
   order by (k.situacao = 'Ativo') desc, coalesce(cl.nome_fantasia, cl.razao_social), k.numero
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
  und as (
    select b.cod_empresa, b.cod_unidade, b.empresa, b.unidade, b.nova, b.itens_ativos,
           (select array_agg(distinct x order by x) from unnest(array_remove(b.contratos || array[l.contrato], null)) x) as contratos,
           (case when b.nova then l.contrato is null else b.algum_sem end) as algum_sem
      from base b left join public.fat_unidade_contrato l on l.cod_empresa = b.cod_empresa and l.cod_unidade = b.cod_unidade),
  -- contrato ATIVO mais usado nas outras unidades da mesma empresa
  viz as (
    select distinct on (u.cod_empresa, u.cod_unidade) u.cod_empresa, u.cod_unidade, o.contrato, o.qtd
      from und u
      join lateral (
        select x.contrato, count(distinct x.cod_unidade) as qtd
          from (select i.contrato, i.cod_empresa, i.cod_unidade from public.fat_itens i where i.status = 'ATIVO' and i.contrato is not null
                union select l.contrato, l.cod_empresa, l.cod_unidade from public.fat_unidade_contrato l) x
          join public.contratos k on k.numero = x.contrato and k.situacao = 'Ativo'
         where x.cod_empresa = u.cod_empresa and x.cod_unidade <> u.cod_unidade
         group by x.contrato) o on true
     where u.algum_sem
     order by u.cod_empresa, u.cod_unidade, o.qtd desc, o.contrato),
  -- contrato ATIVO do Omie cujo cliente tem o mesmo nome da empresa (só quando é único)
  nome as (
    select u.cod_empresa, u.cod_unidade, (array_agg(k.numero order by k.numero))[1] as contrato, count(*) as qtd
      from und u
      join public.contratos k on k.situacao = 'Ativo'
      join public.clientes cl on cl.cnpj = k.cnpj
     where u.algum_sem and length(public.fat_norm(u.empresa)) >= 5
       and (public.fat_norm(cl.nome_fantasia) = public.fat_norm(u.empresa) or public.fat_norm(cl.razao_social) = public.fat_norm(u.empresa)
            or (length(public.fat_norm(cl.nome_fantasia)) >= 5 and public.fat_norm(u.empresa) like public.fat_norm(cl.nome_fantasia) || '%'))
     group by u.cod_empresa, u.cod_unidade)
  select u.cod_empresa, u.cod_unidade, u.empresa, u.unidade, us.usada_para, u.nova, u.itens_ativos, coalesce(us.placas, 0)::int, coalesce(u.contratos, '{}'::text[]),
         case when u.algum_sem then 'sem_contrato'
              when exists (select 1 from unnest(u.contratos) x where not exists (select 1 from public.contratos k where k.numero = x)) then 'inexistente'
              when exists (select 1 from unnest(u.contratos) x join public.contratos k on k.numero = x where k.situacao <> 'Ativo') then 'nao_ativo'
              when cardinality(u.contratos) > 1 then 'varios' else 'ok' end,
         case when viz.contrato is not null then viz.contrato when nome.qtd = 1 then nome.contrato end,
         case when viz.contrato is not null then 'Contrato de ' || viz.qtd || ' outra(s) unidade(s) da empresa' when nome.qtd = 1 then 'Nome do cliente no Omie igual ao da empresa' end
    from und u
    left join public.fat_uso us on us.competencia = (select comp from c) and us.cod_empresa = u.cod_empresa and us.cod_unidade = u.cod_unidade
    left join viz on viz.cod_empresa = u.cod_empresa and viz.cod_unidade = u.cod_unidade
    left join nome on nome.cod_empresa = u.cod_empresa and nome.cod_unidade = u.cod_unidade
   order by u.empresa, u.unidade, u.cod_empresa, u.cod_unidade
$$;

-- Unidades de um contrato: as que têm item no contrato e as só vinculadas (unidades novas do consolidado)
create or replace function public.fn_fat_contrato_unidades(p_competencia date, p_contrato text) returns table (
  cod_empresa int, cod_unidade int, empresa text, unidade text, placas int, itens_ativos int, itens int, valor numeric, nova boolean)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  und as (
    select i.cod_empresa, i.cod_unidade from public.fat_itens i where i.contrato = p_contrato
    union select l.cod_empresa, l.cod_unidade from public.fat_unidade_contrato l where l.contrato = p_contrato)
  select u.cod_empresa, u.cod_unidade,
         coalesce((select max(i.empresa) from public.fat_itens i where i.cod_empresa = u.cod_empresa), us.empresa),
         coalesce((select max(i.unidade) from public.fat_itens i where i.cod_empresa = u.cod_empresa and i.cod_unidade = u.cod_unidade), us.unidade),
         coalesce(us.placas, 0)::int,
         (select count(*) from public.fat_itens i where i.contrato = p_contrato and i.cod_empresa = u.cod_empresa and i.cod_unidade = u.cod_unidade and i.status = 'ATIVO')::int,
         (select count(*) from public.fat_itens i where i.contrato = p_contrato and i.cod_empresa = u.cod_empresa and i.cod_unidade = u.cod_unidade)::int,
         coalesce((select sum(l.valor_final) filter (where l.cobra) from public.vw_fat_linhas l where l.competencia = (select comp from c) and l.contrato = p_contrato and l.cod_empresa = u.cod_empresa and l.cod_unidade = u.cod_unidade), 0),
         not exists (select 1 from public.fat_itens i where i.cod_empresa = u.cod_empresa and i.cod_unidade = u.cod_unidade)
    from und u
    left join public.fat_uso us on us.competencia = (select comp from c) and us.cod_empresa = u.cod_empresa and us.cod_unidade = u.cod_unidade
   order by coalesce(us.placas, 0) desc, 3, 4, u.cod_empresa, u.cod_unidade
$$;

-- Um contrato por linha (todos os contratos do cadastro e os que só têm unidade vinculada). Unidades e placas: itens ATIVOS e unidades vinculadas; cada unidade entra uma vez.
create or replace function public.fn_fat_contrato_totais(p_competencia date) returns table (
  contrato text, unidades int, placas int, servicos int, itens_ativos int, itens_total int)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  u as (
    select i.contrato, i.cod_empresa, i.cod_unidade from public.fat_itens i where i.status = 'ATIVO' and i.contrato is not null
    union select l.contrato, l.cod_empresa, l.cod_unidade from public.fat_unidade_contrato l),
  up as (
    select u.contrato, count(*)::int as unidades, coalesce(sum(us.placas), 0)::int as placas
      from u left join public.fat_uso us on us.competencia = (select comp from c) and us.cod_empresa = u.cod_empresa and us.cod_unidade = u.cod_unidade
     group by u.contrato),
  it as (
    select i.contrato, count(*) filter (where i.status = 'ATIVO')::int as itens_ativos, count(*)::int as itens_total,
           count(distinct i.codigo_produto) filter (where i.status = 'ATIVO')::int as servicos
      from public.fat_itens i where i.contrato is not null group by i.contrato),
  ct as (select i.contrato from public.fat_itens i where i.contrato is not null union select l.contrato from public.fat_unidade_contrato l)
  select ct.contrato, coalesce(up.unidades, 0), coalesce(up.placas, 0), coalesce(it.servicos, 0), coalesce(it.itens_ativos, 0), coalesce(it.itens_total, 0)
    from ct left join it on it.contrato = ct.contrato left join up on up.contrato = ct.contrato
   order by ct.contrato
$$;

-- Grava o contrato nas unidades escolhidas (com ou sem item).
--   p_unidades        [{cod_empresa, cod_unidade}, …]
--   p_so_sem_contrato true = nos itens só mexe nos sem contrato (ou com contrato que não existe/não está ativo no Omie); false = em todos os itens do escopo
--   p_ativos          true = só itens ATIVOS; false = também inativos/suspensos/em teste da unidade
-- O vínculo da unidade (fat_unidade_contrato) sempre é gravado: é ele que vale para os serviços que forem cadastrados depois.
-- Devolve {unidades, itens}. O histórico do contratado registra a mudança de contrato de cada item.
create or replace function public.fat_vincular_unidades(p_unidades jsonb, p_contrato text, p_so_sem_contrato boolean default false, p_ativos boolean default true) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_n int := 0; v_u int := 0; r record;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para corrigir o cadastro do faturamento.' using errcode = '42501'; end if;
  p_contrato := nullif(trim(coalesce(p_contrato, '')), '');
  if p_contrato is null then raise exception 'Escolha o contrato.'; end if;
  if not exists (select 1 from public.contratos k where k.numero = p_contrato) then
    raise exception 'O contrato % não está nos contratos importados do Omie. Importe o relatório de serviços ou confira o número.', p_contrato;
  end if;
  if p_unidades is null or jsonb_typeof(p_unidades) <> 'array' or jsonb_array_length(p_unidades) = 0 then raise exception 'Escolha ao menos uma unidade.'; end if;
  insert into public.fat_unidade_contrato (cod_empresa, cod_unidade, contrato, vinculado_por)
  select distinct u.cod_empresa, u.cod_unidade, p_contrato, auth.uid()
    from jsonb_to_recordset(p_unidades) as u(cod_empresa int, cod_unidade int) where u.cod_empresa is not null and u.cod_unidade is not null
  on conflict (cod_empresa, cod_unidade) do update set contrato = excluded.contrato, vinculado_em = now(), vinculado_por = excluded.vinculado_por;
  get diagnostics v_u = row_count;
  for r in
    select i.id from public.fat_itens i
      join jsonb_to_recordset(p_unidades) as u(cod_empresa int, cod_unidade int) on u.cod_empresa = i.cod_empresa and u.cod_unidade = i.cod_unidade
     where (not p_ativos or i.status = 'ATIVO')
       and i.contrato is distinct from p_contrato
       and (not p_so_sem_contrato or i.contrato is null or not exists (select 1 from public.contratos k where k.numero = i.contrato and k.situacao = 'Ativo'))
     order by i.id
  loop
    perform public.fat_atualizar_item(r.id, jsonb_build_object('contrato', p_contrato));
    v_n := v_n + 1;
  end loop;
  return jsonb_build_object('unidades', v_u, 'itens', v_n);
end $$;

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

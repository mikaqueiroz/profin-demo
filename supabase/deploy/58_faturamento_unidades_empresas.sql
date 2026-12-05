-- ProFin — atualização 0058 (faturamento: unidade em mais de um contrato, só ATIVO/SUSPENSO no cadastro, abas de Unidades e Empresas com códigos do Omie). Para bancos que JÁ rodaram 0057. Pode ser rodado de novo sem erro.
-- ATENÇÃO: ao rodar, os itens INATIVO e CANCELADO são arquivados (fat_itens_removidos, restaurável) e apagados do cadastro; ficam os que cobraram no último ciclo calculado.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0058 — Faturamento: unidade em mais de um contrato, só ATIVO/SUSPENSO no cadastro e abas de Unidades e Empresas (com os códigos do Omie).
--  1) Unidade em MAIS DE UM contrato: o vínculo unidade → contrato passa a aceitar vários contratos por unidade. fat_vincular_unidades ganha p_acrescentar:
--     true = acrescenta o contrato (a unidade fica também nele; só itens sem contrato ou em contrato inexistente/não ativo recebem este contrato);
--     false = move (troca os vínculos da unidade por este contrato). Item novo sem contrato herda o contrato da unidade quando ela tem um só.
--  2) Só ATIVO e SUSPENSO: fat_remover_inativos() arquiva (fat_itens_removidos, com a linha inteira em jsonb, dá para restaurar) e apaga os itens INATIVO e CANCELADO.
--     Ficam por enquanto os que cobraram no último ciclo calculado (precisam aparecer como “deixou de cobrar” na conferência); rode de novo depois do próximo ciclo.
--     A importação da BASE não traz mais item inativo/cancelado que não exista no cadastro. Só ativo e suspenso viram inativos (pela edição, com motivo).
--  3) Empresas e Unidades: fat_empresa_omie liga cada empresa do Opslog (código da empresa) a um ou mais códigos do Omie; fn_fat_empresas e fn_fat_unidades alimentam as abas.
-- Pode ser rodado de novo sem erro.

-- ── 1) várias contratos por unidade ─────────────────────────────────────────
alter table public.fat_unidade_contrato drop constraint if exists fat_unidade_contrato_pkey;
alter table public.fat_unidade_contrato add constraint fat_unidade_contrato_pkey primary key (cod_empresa, cod_unidade, contrato);

create or replace function public.fat_itens_contrato_padrao_trg() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.contrato is null then
    select l.contrato into new.contrato from public.fat_unidade_contrato l
     where l.cod_empresa = new.cod_empresa and l.cod_unidade = new.cod_unidade
       and (select count(*) from public.fat_unidade_contrato x where x.cod_empresa = new.cod_empresa and x.cod_unidade = new.cod_unidade) = 1;
  end if;
  return new;
end $$;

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

drop function if exists public.fat_vincular_unidades(jsonb, text, boolean, boolean);
create or replace function public.fat_vincular_unidades(p_unidades jsonb, p_contrato text, p_so_sem_contrato boolean default false, p_ativos boolean default true, p_acrescentar boolean default false) returns jsonb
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
  if not p_acrescentar then   -- mover: a unidade deixa os outros contratos
    delete from public.fat_unidade_contrato l using jsonb_to_recordset(p_unidades) as u(cod_empresa int, cod_unidade int)
     where l.cod_empresa = u.cod_empresa and l.cod_unidade = u.cod_unidade and l.contrato <> p_contrato;
  end if;
  insert into public.fat_unidade_contrato (cod_empresa, cod_unidade, contrato, vinculado_por)
  select distinct u.cod_empresa, u.cod_unidade, p_contrato, auth.uid()
    from jsonb_to_recordset(p_unidades) as u(cod_empresa int, cod_unidade int) where u.cod_empresa is not null and u.cod_unidade is not null
  on conflict (cod_empresa, cod_unidade, contrato) do update set vinculado_em = now(), vinculado_por = excluded.vinculado_por;
  get diagnostics v_u = row_count;
  for r in
    select i.id from public.fat_itens i
      join jsonb_to_recordset(p_unidades) as u(cod_empresa int, cod_unidade int) on u.cod_empresa = i.cod_empresa and u.cod_unidade = i.cod_unidade
     where (not p_ativos or i.status = 'ATIVO')
       and i.contrato is distinct from p_contrato
       and ((not p_so_sem_contrato and not p_acrescentar) or i.contrato is null or not exists (select 1 from public.contratos k where k.numero = i.contrato and k.situacao = 'Ativo'))
     order by i.id
  loop
    perform public.fat_atualizar_item(r.id, jsonb_build_object('contrato', p_contrato));
    v_n := v_n + 1;
  end loop;
  return jsonb_build_object('unidades', v_u, 'itens', v_n);
end $$;

-- ── 2) só ATIVO e SUSPENSO no cadastro ──────────────────────────────────────
create table if not exists public.fat_itens_removidos (
  id          bigint primary key,
  removido_em timestamptz not null default now(),
  removido_por uuid,
  motivo      text,
  item        jsonb not null
);
alter table public.fat_itens_removidos enable row level security;
drop policy if exists fat_itens_removidos_select on public.fat_itens_removidos;
create policy fat_itens_removidos_select on public.fat_itens_removidos for select to authenticated using ((select public.has_role('admin', 'analista')));

create or replace function public.fat_remover_inativos() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_ult date; v_rem int; v_ficam int;
begin
  if auth.uid() is not null and not public.has_role('admin') then raise exception 'Só o administrador remove os itens inativos e cancelados.' using errcode = '42501'; end if;
  select max(competencia) into v_ult from public.fat_linhas;
  with alvo as (
    select i.id from public.fat_itens i
     where i.status in ('INATIVO', 'CANCELADO')
       and not exists (select 1 from public.fat_linhas l where l.item_id = i.id and v_ult is not null and l.competencia >= (v_ult - interval '1 month')::date and (l.cobra or coalesce(l.valor_ant, 0) > 0))),
  arq as (
    insert into public.fat_itens_removidos (id, removido_por, motivo, item)
    select i.id, auth.uid(), 'Item ' || lower(i.status) || ' removido do cadastro', to_jsonb(i) from public.fat_itens i join alvo a on a.id = i.id
    on conflict (id) do nothing returning id),
  del as (delete from public.fat_itens i using alvo a where a.id = i.id returning i.id)
  select count(*) into v_rem from del;
  select count(*) into v_ficam from public.fat_itens where status in ('INATIVO', 'CANCELADO');
  return jsonb_build_object('removidos', v_rem, 'mantidos_ate_o_proximo_ciclo', v_ficam);
end $$;

create or replace function public.importar_fat_itens(p_linhas jsonb, p_arquivo text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_n int; v_novos int; v_pulados int; v_ign int;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para importar o cadastro do faturamento.' using errcode = '42501'; end if;
  if p_linhas is null or jsonb_typeof(p_linhas) <> 'array' or jsonb_array_length(p_linhas) = 0 then raise exception 'O lote do cadastro está vazio.'; end if;
  select count(*) into v_n from jsonb_array_elements(p_linhas);
  select count(*) into v_novos from jsonb_to_recordset(p_linhas) as x(chave text, status text) where not exists (select 1 from public.fat_itens i where i.chave = x.chave) and upper(coalesce(x.status, '')) not in ('INATIVO', 'CANCELADO');
  select count(*) into v_ign from jsonb_to_recordset(p_linhas) as x(chave text, status text) where not exists (select 1 from public.fat_itens i where i.chave = x.chave) and upper(coalesce(x.status, '')) in ('INATIVO', 'CANCELADO');
  select count(*) into v_pulados from jsonb_to_recordset(p_linhas) as x(chave text) join public.fat_itens i on i.chave = x.chave and i.editado_em is not null;
  insert into public.fat_itens as i (chave, projeto_omie, contrato, cod_empresa, empresa, cod_unidade, unidade, status, pre_nota, boleto, em_cobranca, inicio_cobranca, data_contrato, pipedrive,
         modo, codigo_produto, produto, valor_fixo, placa_fixo, fx1_qtd, fx1_valor, fx2_qtd, fx2_valor, fx3_qtd, fx3_valor, fx4_qtd, fx4_valor, fx5_qtd, fx5_valor,
         kit_valor, kit_qtd, soma_grupo, observacao, cancelamento_data, cancelamento_motivo, cancelamento_obs)
  select x.chave, x.projeto_omie, x.contrato, x.cod_empresa, x.empresa, x.cod_unidade, x.unidade, x.status, x.pre_nota, x.boleto, x.em_cobranca, x.inicio_cobranca, x.data_contrato, x.pipedrive,
         x.modo, x.codigo_produto, x.produto, x.valor_fixo, x.placa_fixo, x.fx1_qtd, x.fx1_valor, x.fx2_qtd, x.fx2_valor, x.fx3_qtd, x.fx3_valor, x.fx4_qtd, x.fx4_valor, x.fx5_qtd, x.fx5_valor,
         x.kit_valor, x.kit_qtd, coalesce(x.soma_grupo, false), x.observacao, x.cancelamento_data, x.cancelamento_motivo, x.cancelamento_obs
    from jsonb_to_recordset(p_linhas) as x(chave text, projeto_omie text, contrato text, cod_empresa int, empresa text, cod_unidade int, unidade text, status text, pre_nota boolean, boleto boolean,
         em_cobranca boolean, inicio_cobranca date, data_contrato date, pipedrive text, modo text, codigo_produto text, produto text, valor_fixo numeric, placa_fixo numeric,
         fx1_qtd numeric, fx1_valor numeric, fx2_qtd numeric, fx2_valor numeric, fx3_qtd numeric, fx3_valor numeric, fx4_qtd numeric, fx4_valor numeric, fx5_qtd numeric, fx5_valor numeric,
         kit_valor numeric, kit_qtd numeric, soma_grupo boolean, observacao text, cancelamento_data date, cancelamento_motivo text, cancelamento_obs text)
   where not (upper(coalesce(x.status, '')) in ('INATIVO', 'CANCELADO') and not exists (select 1 from public.fat_itens e where e.chave = x.chave))   -- só ATIVO e SUSPENSO entram; quem já está no cadastro continua sendo atualizado (é assim que vira inativo)
  on conflict (chave) do update set
    projeto_omie = excluded.projeto_omie, contrato = excluded.contrato, empresa = excluded.empresa, unidade = excluded.unidade, status = excluded.status, pre_nota = excluded.pre_nota,
    boleto = excluded.boleto, em_cobranca = excluded.em_cobranca, inicio_cobranca = excluded.inicio_cobranca, data_contrato = excluded.data_contrato, pipedrive = excluded.pipedrive,
    modo = excluded.modo, produto = excluded.produto, valor_fixo = excluded.valor_fixo, placa_fixo = excluded.placa_fixo,
    fx1_qtd = excluded.fx1_qtd, fx1_valor = excluded.fx1_valor, fx2_qtd = excluded.fx2_qtd, fx2_valor = excluded.fx2_valor, fx3_qtd = excluded.fx3_qtd, fx3_valor = excluded.fx3_valor,
    fx4_qtd = excluded.fx4_qtd, fx4_valor = excluded.fx4_valor, fx5_qtd = excluded.fx5_qtd, fx5_valor = excluded.fx5_valor,
    kit_valor = excluded.kit_valor, kit_qtd = excluded.kit_qtd, soma_grupo = excluded.soma_grupo, observacao = excluded.observacao,
    cancelamento_data = excluded.cancelamento_data, cancelamento_motivo = excluded.cancelamento_motivo, cancelamento_obs = excluded.cancelamento_obs
   where i.editado_em is null;
  return jsonb_build_object('linhas', v_n, 'novos', v_novos, 'mantidos_por_correcao', v_pulados, 'ignorados_inativos', v_ign);
end $$;

-- ── 3) Empresas (código da empresa × códigos do Omie) e Unidades ────────────
create table if not exists public.fat_empresa_omie (
  cod_empresa int  not null,
  codigo_omie text not null,
  cnpj        text,
  observacao  text,
  criado_em   timestamptz not null default now(),
  criado_por  uuid,
  primary key (cod_empresa, codigo_omie)
);
create index if not exists fat_empresa_omie_codigo_idx on public.fat_empresa_omie (codigo_omie);
alter table public.fat_empresa_omie enable row level security;
drop policy if exists fat_empresa_omie_select on public.fat_empresa_omie;
create policy fat_empresa_omie_select on public.fat_empresa_omie for select to authenticated using ((select public.is_member()));

-- Acrescenta (ou atualiza) um código do Omie da empresa; a empresa pode ter vários.
create or replace function public.fat_empresa_omie_salvar(p_cod_empresa int, p_codigo_omie text, p_cnpj text default null, p_observacao text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_cnpj text := nullif(regexp_replace(coalesce(p_cnpj, ''), '\D', '', 'g'), '');
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para vincular empresas ao Omie.' using errcode = '42501'; end if;
  p_codigo_omie := nullif(trim(coalesce(p_codigo_omie, '')), '');
  if p_cod_empresa is null then raise exception 'Informe o código da empresa.'; end if;
  if p_codigo_omie is null then raise exception 'Informe o código do Omie.'; end if;
  if v_cnpj is not null and length(v_cnpj) not in (11, 14) then raise exception 'CNPJ/CPF inválido: informe 11 ou 14 dígitos.'; end if;
  insert into public.fat_empresa_omie (cod_empresa, codigo_omie, cnpj, observacao, criado_por) values (p_cod_empresa, p_codigo_omie, v_cnpj, nullif(trim(coalesce(p_observacao, '')), ''), auth.uid())
  on conflict (cod_empresa, codigo_omie) do update set cnpj = excluded.cnpj, observacao = excluded.observacao;
end $$;

create or replace function public.fat_empresa_omie_remover(p_cod_empresa int, p_codigo_omie text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para vincular empresas ao Omie.' using errcode = '42501'; end if;
  delete from public.fat_empresa_omie where cod_empresa = p_cod_empresa and codigo_omie = p_codigo_omie;
end $$;

-- Uma unidade por linha: as que têm item ATIVO ou SUSPENSO e as novas operacionais do consolidado.
create or replace function public.fn_fat_unidades(p_competencia date) returns table (
  cod_empresa int, cod_unidade int, empresa text, unidade text, usada_para text, nova boolean, itens_ativos int, itens_suspensos int, placas int, contratos text[], servicos text)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  it as (
    select i.cod_empresa, i.cod_unidade, max(i.empresa) as empresa, max(i.unidade) as unidade,
           (count(*) filter (where i.status = 'ATIVO'))::int as itens_ativos, (count(*) filter (where i.status = 'SUSPENSO'))::int as itens_suspensos,
           array_remove(array_agg(distinct i.contrato), null) as contratos,
           string_agg(distinct i.codigo_produto, ', ') filter (where i.status in ('ATIVO', 'SUSPENSO')) as servicos
      from public.fat_itens i where i.status in ('ATIVO', 'SUSPENSO') group by i.cod_empresa, i.cod_unidade),
  lk as (select l.cod_empresa, l.cod_unidade, array_agg(l.contrato order by l.contrato) as contratos from public.fat_unidade_contrato l group by l.cod_empresa, l.cod_unidade),
  novas as (
    select u.cod_empresa, u.cod_unidade, u.empresa, u.unidade from public.fat_uso u
     where u.competencia = (select comp from c) and u.usada_para = 'OPERACIONAL' and coalesce(u.placas, 0) > 0
       and not exists (select 1 from public.fat_itens i where i.cod_empresa = u.cod_empresa and i.cod_unidade = u.cod_unidade)),
  base as (
    select it.cod_empresa, it.cod_unidade, it.empresa, it.unidade, false as nova, it.itens_ativos, it.itens_suspensos, it.contratos, it.servicos from it
    union all
    select n.cod_empresa, n.cod_unidade, n.empresa, n.unidade, true, 0, 0, '{}'::text[], null::text from novas n)
  select b.cod_empresa, b.cod_unidade, b.empresa, b.unidade, us.usada_para, b.nova, b.itens_ativos, b.itens_suspensos, coalesce(us.placas, 0)::int,
         coalesce((select array_agg(distinct x order by x) from unnest(array_remove(b.contratos || coalesce(lk.contratos, '{}'::text[]), null)) x), '{}'::text[]), b.servicos
    from base b
    left join lk on lk.cod_empresa = b.cod_empresa and lk.cod_unidade = b.cod_unidade
    left join public.fat_uso us on us.competencia = (select comp from c) and us.cod_empresa = b.cod_empresa and us.cod_unidade = b.cod_unidade
   order by b.empresa, b.unidade, b.cod_empresa, b.cod_unidade
$$;

-- Uma empresa por linha, com os códigos do Omie ligados a ela (pode haver mais de um).
create or replace function public.fn_fat_empresas(p_competencia date) returns table (
  cod_empresa int, empresa text, unidades int, itens_ativos int, placas int, contratos text[], omie jsonb)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  und as (select u.* from public.fn_fat_unidades(p_competencia) u),
  emp as (
    select u.cod_empresa, max(u.empresa) as empresa, count(*)::int as unidades, sum(u.itens_ativos)::int as itens_ativos, sum(u.placas)::int as placas
      from und u group by u.cod_empresa
    union
    select o.cod_empresa, (select max(i.empresa) from public.fat_itens i where i.cod_empresa = o.cod_empresa), 0, 0, 0
      from public.fat_empresa_omie o where not exists (select 1 from und x where x.cod_empresa = o.cod_empresa) group by o.cod_empresa)
  select e.cod_empresa, e.empresa, e.unidades, e.itens_ativos, e.placas, coalesce((select array_agg(distinct x order by x) from und u2 cross join lateral unnest(u2.contratos) x where u2.cod_empresa = e.cod_empresa), '{}'::text[]),
         coalesce((select jsonb_agg(jsonb_build_object('codigo_omie', o.codigo_omie, 'cnpj', o.cnpj, 'cliente', coalesce(cl.nome_fantasia, cl.razao_social), 'observacao', o.observacao) order by o.codigo_omie)
                     from public.fat_empresa_omie o left join public.clientes cl on cl.cnpj = o.cnpj where o.cod_empresa = e.cod_empresa), '[]'::jsonb)
    from emp e
   order by e.empresa, e.cod_empresa
$$;

-- Limpeza única: só ATIVO e SUSPENSO ficam (o que cobrou no último ciclo permanece até o próximo fechar)
select public.fat_remover_inativos();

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

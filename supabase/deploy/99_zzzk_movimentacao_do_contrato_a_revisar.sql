-- ProFin — atualização 0189 (movimentação no contrato fica marcada para revisão: unidade movida, empresa ou serviço retirado, implantação). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0189 — Movimentação no contrato fica marcada para REVISÃO.
-- Qualquer movimentação que muda o que o contrato fatura — unidade vinculada ou movida para ele, unidade ou empresa que saiu, serviço cancelado, implantação do mês — passa a gerar um aviso no contrato
-- até alguém revisar (contrato_movimentacoes). Assim dá para identificar o que precisa ser visto de novo, no contrato de origem e no de destino.
--   • _contrato_movimentacao(contrato, tipo, detalhe): registra o aviso (mês em andamento, quem e quando) e, se o contrato já estava conferido e ainda não teve pré-nota nem lançamento, reabre a conferência
--     (volta a “não revisado”, com nota) — o valor dele mudou e precisa ser conferido de novo;
--   • quando o contrato é marcado como conferido de novo (botão, Resolver o mês), os avisos pendentes dele são dados como revisados (quem e quando);
--   • contrato_movimentacao_revisar(contrato): dá os avisos como revisados sem conferir o contrato;
--   • o Resolver o mês passa a apontar “Movimentação do contrato a revisar” (e “Resolver os sem mudança” não resolve esses contratos);
--   • fat_vincular_unidades, fat_unidade_desvincular, fat_empresa_desvincular, contrato_servico_cancelar e contrato_implantacao_do_mes registram o aviso.
-- Pode ser rodado de novo sem erro.

create table if not exists public.contrato_movimentacoes (
  id             bigint generated always as identity primary key,
  contrato       text not null,
  competencia    date not null,
  tipo           text not null,
  detalhe        text,
  em             timestamptz not null default now(),
  por            uuid default auth.uid(),
  por_nome       text,
  revisada_em    timestamptz,
  revisada_por   uuid,
  revisada_nome  text
);
create index if not exists contrato_movimentacoes_contrato_idx on public.contrato_movimentacoes (contrato, em desc);
create index if not exists contrato_movimentacoes_pendentes_idx on public.contrato_movimentacoes (contrato) where revisada_em is null;
alter table public.contrato_movimentacoes enable row level security;
drop policy if exists contrato_movimentacoes_select on public.contrato_movimentacoes;
create policy contrato_movimentacoes_select on public.contrato_movimentacoes for select to authenticated using ((select public.is_member()));
grant select on public.contrato_movimentacoes to authenticated;

create or replace view public.vw_contrato_movimentacoes_pendentes with (security_invoker = true) as
select m.id, m.contrato, m.competencia, m.tipo, m.detalhe, m.em, m.por_nome from public.contrato_movimentacoes m where m.revisada_em is null;
grant select on public.vw_contrato_movimentacoes_pendentes to authenticated;

create or replace function public._contrato_movimentacao(p_contrato text, p_tipo text, p_detalhe text) returns void
language plpgsql security definer set search_path = public as $$
declare v_comp date := public._fat_competencia_em_andamento(); v_nome text;
begin
  if nullif(trim(coalesce(p_contrato, '')), '') is null then return; end if;
  select coalesce(nome, email) into v_nome from public.profiles where id = auth.uid();
  insert into public.contrato_movimentacoes (contrato, competencia, tipo, detalhe, por_nome) values (p_contrato, v_comp, p_tipo, p_detalhe, v_nome);
  -- contrato conferido (sem pré-nota enviada nem lançamento) volta a não revisado: o valor mudou
  update public.fat_andamento a set conferido = false, conferido_por = null, conferido_em = null, nota = 'Reaberto: movimentação do contrato a revisar'
   where a.competencia = v_comp and a.contrato = p_contrato and a.conferido and not a.pre_nota_enviada and not a.faturado;
end $$;

create or replace function public.contrato_movimentacao_revisar(p_contrato text) returns int
language plpgsql security definer set search_path = public as $$
declare v_n int; v_nome text;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para revisar movimentações do contrato.' using errcode = '42501'; end if;
  select coalesce(nome, email) into v_nome from public.profiles where id = auth.uid();
  update public.contrato_movimentacoes set revisada_em = now(), revisada_por = auth.uid(), revisada_nome = v_nome where contrato = p_contrato and revisada_em is null;
  get diagnostics v_n = row_count;
  return v_n;
end $$;

-- contrato conferido de novo: os avisos pendentes dele estão revisados
create or replace function public.fat_andamento_revisa_movimentacoes() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_nome text;
begin
  if new.conferido and (tg_op = 'INSERT' or not coalesce(old.conferido, false)) then
    select coalesce(nome, email) into v_nome from public.profiles where id = auth.uid();
    update public.contrato_movimentacoes set revisada_em = now(), revisada_por = auth.uid(), revisada_nome = v_nome where contrato = new.contrato and revisada_em is null;
  end if;
  return null;
end $$;
drop trigger if exists trg_fat_andamento_revisa_movimentacoes on public.fat_andamento;
create trigger trg_fat_andamento_revisa_movimentacoes after insert or update of conferido on public.fat_andamento for each row execute function public.fat_andamento_revisa_movimentacoes();

create or replace function public.fat_vincular_unidades(p_unidades jsonb, p_contrato text, p_so_sem_contrato boolean default false, p_ativos boolean default true, p_acrescentar boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_n int := 0; v_u int := 0; r record; v_saiu text[] := '{}'; v_det text; v_c text;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para corrigir o cadastro do faturamento.' using errcode = '42501'; end if;
  p_contrato := nullif(trim(coalesce(p_contrato, '')), '');
  if p_contrato is null then raise exception 'Escolha o contrato.'; end if;
  if not exists (select 1 from public.contratos k where k.numero = p_contrato) then
    raise exception 'O contrato % não está nos contratos importados do Omie. Importe o relatório de serviços ou confira o número.', p_contrato;
  end if;
  if p_unidades is null or jsonb_typeof(p_unidades) <> 'array' or jsonb_array_length(p_unidades) = 0 then raise exception 'Escolha ao menos uma unidade.'; end if;
  -- contratos de onde as unidades saem (movimentação a revisar)
  if not p_acrescentar then
    select coalesce(array_agg(distinct x.contrato), '{}') into v_saiu from (
      select l.contrato from public.fat_unidade_contrato l join jsonb_to_recordset(p_unidades) as u(cod_empresa int, cod_unidade int) on u.cod_empresa = l.cod_empresa and u.cod_unidade = l.cod_unidade where l.contrato <> p_contrato
      union select i.contrato from public.fat_itens i join jsonb_to_recordset(p_unidades) as u(cod_empresa int, cod_unidade int) on u.cod_empresa = i.cod_empresa and u.cod_unidade = i.cod_unidade where i.contrato is not null and i.contrato <> p_contrato and i.status = 'ATIVO') x;
  end if;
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
       and ((not p_so_sem_contrato and not p_acrescentar) or i.contrato is null or not exists (select 1 from public.contratos k where k.numero = i.contrato))   -- contrato suspenso ou cancelado no Omie é só sinalizado: o item continua nele
     order by i.id
  loop
    perform public.fat_atualizar_item(r.id, jsonb_build_object('contrato', p_contrato));
    v_n := v_n + 1;
  end loop;
  if v_u > 0 or v_n > 0 then
    select string_agg(distinct coalesce((select max(i.unidade) from public.fat_itens i where i.cod_empresa = u.cod_empresa and i.cod_unidade = u.cod_unidade), u.cod_empresa || '/' || u.cod_unidade), ', ') into v_det
      from jsonb_to_recordset(p_unidades) as u(cod_empresa int, cod_unidade int);
    perform public._contrato_movimentacao(p_contrato, 'unidade_entrou', 'Unidade(s) vinculada(s) ou movida(s) para este contrato: ' || coalesce(v_det, '—'));
    foreach v_c in array v_saiu loop
      perform public._contrato_movimentacao(v_c, 'unidade_saiu', 'Unidade(s) que saíram deste contrato (movidas para ' || p_contrato || '): ' || coalesce(v_det, '—'));
    end loop;
  end if;
  return jsonb_build_object('unidades', v_u, 'itens', v_n);
end $$;

create or replace function public.contrato_servico_cancelar(p_contrato text, p_codigo_produto text, p_data date, p_motivo text, p_obs text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_cod text := upper(trim(coalesce(p_codigo_produto, ''))); v_modelo jsonb; v_itens jsonb; v_prod text; v_prod_i text; v_id bigint;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para cancelar serviços do contrato.' using errcode = '42501'; end if;
  if not exists (select 1 from public.contratos where numero = p_contrato) then raise exception 'Contrato % não encontrado.', p_contrato; end if;
  if p_data is null or p_data > public.hoje() then raise exception 'Informe a data do cancelamento: hoje ou anterior. Para uma data futura, cancele no dia.'; end if;
  if not exists (select 1 from public.fat_motivos_cancelamento m where m.motivo = p_motivo and m.ativo) then raise exception 'Escolha o motivo do cancelamento na lista.'; end if;
  if exists (select 1 from public.contrato_servico_cancelamentos c where c.contrato = p_contrato and c.codigo_produto = v_cod and c.reativado_em is null) then raise exception 'O serviço % já está cancelado neste contrato.', v_cod; end if;
  select to_jsonb(s), s.produto into v_modelo, v_prod from public.contrato_servicos s where s.contrato = p_contrato and s.codigo_produto = v_cod;
  select coalesce(jsonb_agg(jsonb_build_object('id', i.id, 'status', i.status) order by i.id), '[]'::jsonb), max(i.produto) into v_itens, v_prod_i
    from public.fat_itens i where i.contrato = p_contrato and i.codigo_produto = v_cod and i.status = 'ATIVO';
  if v_modelo is null and jsonb_array_length(v_itens) = 0 then raise exception 'O serviço % não tem cadastro ativo neste contrato.', v_cod; end if;

  update public.fat_itens set status = 'INATIVO', cancelamento_data = p_data, cancelamento_motivo = p_motivo, cancelamento_obs = nullif(trim(coalesce(p_obs, '')), ''), editado_em = now(), editado_por = auth.uid()
   where contrato = p_contrato and codigo_produto = v_cod and status = 'ATIVO';
  delete from public.contrato_servicos where contrato = p_contrato and codigo_produto = v_cod;
  delete from public.contrato_servico_validar where contrato = p_contrato and codigo_produto = v_cod;
  insert into public.contrato_servico_cancelamentos (contrato, codigo_produto, produto, cancelado_em, motivo, observacao, modelo, itens)
  values (p_contrato, v_cod, coalesce(v_prod, v_prod_i), p_data, p_motivo, nullif(trim(coalesce(p_obs, '')), ''), v_modelo, v_itens) returning id into v_id;
  perform public._contrato_movimentacao(p_contrato, 'servico_cancelado', 'Serviço ' || v_cod || ' cancelado (' || p_motivo || ')');
  return jsonb_build_object('id', v_id, 'itens', jsonb_array_length(v_itens), 'modelo', v_modelo is not null);
end $$;

create or replace function public.fat_empresa_desvincular(p_cod_empresa int, p_contrato text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_cod int := 0; v_uni int := 0; v_it int := 0;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para desvincular empresas de contratos.' using errcode = '42501'; end if;
  p_contrato := nullif(trim(coalesce(p_contrato, '')), '');
  if p_cod_empresa is null or p_contrato is null then raise exception 'Informe a empresa e o contrato.'; end if;

  delete from public.fat_empresa_omie where cod_empresa = p_cod_empresa and codigo_omie = p_contrato;
  get diagnostics v_cod = row_count;
  delete from public.fat_unidade_contrato where cod_empresa = p_cod_empresa and contrato = p_contrato;
  get diagnostics v_uni = row_count;
  update public.fat_itens set contrato = null, editado_em = now(), editado_por = auth.uid()
   where cod_empresa = p_cod_empresa and contrato = p_contrato;
  get diagnostics v_it = row_count;

  if v_cod = 0 and v_uni = 0 and v_it = 0 then raise exception 'A empresa % não está vinculada ao contrato %.', p_cod_empresa, p_contrato; end if;
  perform public._contrato_movimentacao(p_contrato, 'empresa_saiu', 'Empresa do Opslog #' || p_cod_empresa || ' desvinculada do contrato (' || v_uni || ' unidade(s), ' || v_it || ' item(ns))');
  return jsonb_build_object('codigos', v_cod, 'unidades', v_uni, 'itens', v_it);
end $$;

create or replace function public.fat_unidade_desvincular(p_cod_empresa int, p_cod_unidade int, p_contrato text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_uni int := 0; v_it int := 0;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para desvincular unidades de contratos.' using errcode = '42501'; end if;
  p_contrato := nullif(trim(coalesce(p_contrato, '')), '');
  if p_cod_empresa is null or p_cod_unidade is null or p_contrato is null then raise exception 'Informe a empresa, a unidade e o contrato.'; end if;

  delete from public.fat_unidade_contrato where cod_empresa = p_cod_empresa and cod_unidade = p_cod_unidade and contrato = p_contrato;
  get diagnostics v_uni = row_count;
  update public.fat_itens set contrato = null, editado_em = now(), editado_por = auth.uid()
   where cod_empresa = p_cod_empresa and cod_unidade = p_cod_unidade and contrato = p_contrato;
  get diagnostics v_it = row_count;

  if v_uni = 0 and v_it = 0 then raise exception 'A unidade % da empresa % não está vinculada ao contrato %.', p_cod_unidade, p_cod_empresa, p_contrato; end if;
  perform public._contrato_movimentacao(p_contrato, 'unidade_saiu', 'Unidade ' || p_cod_unidade || ' (empresa #' || p_cod_empresa || ') tirada do contrato');
  return jsonb_build_object('unidades', v_uni, 'itens', v_it);
end $$;

create or replace function public.contrato_implantacao_do_mes(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_ctr text := nullif(trim(coalesce(p ->> 'contrato', '')), '');
  v_mes date := date_trunc('month', coalesce(nullif(p ->> 'competencia', '')::date, public.hoje()))::date;
  v_fim date := (date_trunc('month', coalesce(nullif(p ->> 'competencia', '')::date, public.hoje())) + interval '1 month')::date - 1;
  v_prox date := (date_trunc('month', coalesce(nullif(p ->> 'competencia', '')::date, public.hoje())) + interval '1 month')::date;
  v_tem boolean := coalesce((p ->> 'tem')::boolean, false);
  v_valor numeric := nullif(p ->> 'valor', '')::numeric;
  v_modo text := nullif(trim(coalesce(p ->> 'modo', '')), '');
  v_srv text[] := coalesce(array(select upper(x) from jsonb_array_elements_text(coalesce(p -> 'servicos', '[]'::jsonb)) x), '{}');
  v_adiados int := 0; v_n int; k public.contratos;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para registrar a implantação do mês.' using errcode = '42501'; end if;
  select * into k from public.contratos where numero = v_ctr;
  if not found then raise exception 'Contrato % não encontrado.', v_ctr; end if;

  if not v_tem then
    insert into public.contrato_implantacao_pergunta (contrato, competencia, tem) values (v_ctr, v_mes, false)
    on conflict (contrato, competencia) do update set tem = false, modo = null, servicos = null, valor = null, por = auth.uid(), em = now();
    return jsonb_build_object('implantacao', false);
  end if;

  if coalesce(v_valor, 0) <= 0 then raise exception 'Informe o valor da implantação.'; end if;
  if v_modo is null or v_modo not in ('so_implantacao', 'todos', 'alguns') then raise exception 'Informe se será faturada só a implantação, ou também os serviços.'; end if;
  if v_modo = 'alguns' and cardinality(v_srv) = 0 then raise exception 'Escolha os serviços que serão faturados junto com a implantação.'; end if;
  if exists (select 1 from public.contrato_implantacoes i where i.contrato = v_ctr and i.origem = 'contrato' and i.situacao <> 'a_faturar') then
    raise exception 'A implantação do início deste contrato já foi faturada ou cancelada. Registre uma nova implantação em Aditivos.';
  end if;

  -- implantação do contrato (cobrança única no mês)
  update public.contratos set implantacao_valor = v_valor, implantacao_faturar_em = v_mes where numero = v_ctr;
  perform public._contrato_implantacao_sync(v_ctr);

  if v_modo = 'so_implantacao' then
    -- a mensalidade só começa no mês seguinte
    update public.contratos set cobranca_inicio = v_prox where numero = v_ctr and (cobranca_inicio is null or cobranca_inicio <= v_fim);
    update public.contrato_servicos set inicio_cobranca = v_prox where contrato = v_ctr and inicio_cobranca is not null and inicio_cobranca <= v_fim;
    update public.fat_itens set inicio_cobranca = v_prox, editado_em = now(), editado_por = auth.uid() where contrato = v_ctr and inicio_cobranca is not null and inicio_cobranca <= v_fim and status in ('ATIVO', 'SUSPENSO');
    select count(distinct codigo_produto)::int into v_adiados from (select codigo_produto from public.contrato_servicos where contrato = v_ctr union select codigo_produto from public.fat_itens where contrato = v_ctr and status in ('ATIVO', 'SUSPENSO') and codigo_produto is not null) s;
  else
    -- implantação junto com serviços: o início da cobrança que estivesse adiante passa para este mês
    update public.contratos set cobranca_inicio = v_mes where numero = v_ctr and cobranca_inicio > v_fim;
    if v_modo = 'todos' then
      update public.contrato_servicos set inicio_cobranca = v_mes where contrato = v_ctr and inicio_cobranca > v_fim;
      update public.fat_itens set inicio_cobranca = v_mes, editado_em = now(), editado_por = auth.uid() where contrato = v_ctr and inicio_cobranca > v_fim and status in ('ATIVO', 'SUSPENSO');
    else
      -- escolhidos cobram neste mês; os demais começam no mês seguinte
      update public.contrato_servicos set inicio_cobranca = case when upper(codigo_produto) = any (v_srv) then (case when inicio_cobranca > v_fim then v_mes else inicio_cobranca end) else v_prox end where contrato = v_ctr;
      get diagnostics v_n = row_count;
      update public.fat_itens set inicio_cobranca = case when upper(codigo_produto) = any (v_srv) then (case when inicio_cobranca > v_fim then v_mes else inicio_cobranca end) else v_prox end, editado_em = now(), editado_por = auth.uid()
       where contrato = v_ctr and status in ('ATIVO', 'SUSPENSO') and codigo_produto is not null and (upper(codigo_produto) = any (v_srv) and inicio_cobranca > v_fim or not (upper(codigo_produto) = any (v_srv)));
      select count(distinct codigo_produto)::int into v_adiados from (select codigo_produto from public.contrato_servicos where contrato = v_ctr union select codigo_produto from public.fat_itens where contrato = v_ctr and status in ('ATIVO', 'SUSPENSO') and codigo_produto is not null) s
       where not (upper(s.codigo_produto) = any (v_srv));
    end if;
  end if;

  insert into public.contrato_implantacao_pergunta (contrato, competencia, tem, modo, servicos, valor) values (v_ctr, v_mes, true, v_modo, case when v_modo = 'alguns' then v_srv end, v_valor)
  on conflict (contrato, competencia) do update set tem = true, modo = excluded.modo, servicos = excluded.servicos, valor = excluded.valor, por = auth.uid(), em = now();
  perform public._contrato_movimentacao(v_ctr, 'implantacao', 'Implantação de R$ ' || public.fat_brl(v_valor) || ' em ' || to_char(v_mes, 'MM/YYYY') || ' (' || case v_modo when 'so_implantacao' then 'só a implantação' when 'todos' then 'com todos os serviços' else 'com alguns serviços' end || ')');
  return jsonb_build_object('implantacao', true, 'modo', v_modo, 'valor', v_valor, 'servicos_que_comecam_no_mes_seguinte', v_adiados);
end $$;

drop function if exists public.fn_fat_resolver_fila(date);
create or replace function public.fn_fat_resolver_fila(p_competencia date)
returns table (contrato text, cliente text, etapa text, valor_novo numeric, valor_anterior numeric, valor_omie numeric, motivos text[], desconto boolean, desconto_revisado boolean, conferido boolean, resolvido boolean, impacto numeric)
language sql stable as $$
  with comp as (select date_trunc('month', p_competencia)::date as c),
  v as (select x.* from public.vw_fat_contratos x, comp where x.competencia = comp.c),
  vin as (select y.* from public.fn_fat_vinculos(p_competencia) y),
  susp as (select s.contrato from public.fn_fat_suspensos(p_competencia) s where not s.validado),
  nun as (select n.contrato from public.fn_fat_contratos_nunca_faturaram(p_competencia) n where n.respondido_em is null),
  b as (
    select v.contrato, v.cliente, v.etapa, v.valor_novo, v.valor_anterior, v.valor_omie, v.conferido,
           (public.fat_concessao_em_vigor(p_competencia, v.contrato) or coalesce(vin.desconto_itens_pct, 0) > 0) as desconto,
           exists (select 1 from public.fat_desconto_revisao r, comp where r.competencia = comp.c and r.contrato = v.contrato) as desc_rev,
           array_remove(array[
             case when v.qtd_valor > 0 then 'Valor mudou em relação ao mês anterior' end,
             case when v.qtd_faixa > 0 then 'Faixa ou placas mudaram' end,
             case when v.qtd_novos > 0 or v.qtd_removidos > 0 then 'Serviço novo ou removido' end,
             case when v.pendentes_manuais > 0 then 'Valor manual pendente' end,
             case when exists (select 1 from susp where susp.contrato = v.contrato) then 'Suspenso sem validação' end,
             case when exists (select 1 from nun where nun.contrato = v.contrato) then 'Nunca faturou: confirmar' end,
             case when cardinality(coalesce((select array_agg(a) from unnest(vin.alertas) a where not coalesce(vin.revisados ? a, false)), '{}'::text[])) > 0 then 'Alerta de vínculo com outro módulo' end,
             case when exists (select 1 from public.contrato_movimentacoes mv where mv.contrato = v.contrato and mv.revisada_em is null) then 'Movimentação do contrato a revisar' end,
             case when exists (select 1 from public.contrato_implantacoes im, comp where im.contrato = v.contrato and im.situacao = 'a_faturar' and im.faturar_em <= comp.c) then 'Implantação a faturar por OS' end
           ], null) as mot
      from v left join vin on vin.contrato = v.contrato)
  select b.contrato, b.cliente, b.etapa, b.valor_novo, b.valor_anterior, b.valor_omie,
         case when b.desconto then array_append(b.mot, 'Desconto em vigor: revisar') else b.mot end,
         b.desconto, b.desc_rev, b.conferido, (b.conferido and (not b.desconto or b.desc_rev)),
         round(abs(coalesce(b.valor_novo, 0) - coalesce(b.valor_anterior, 0)), 2)
    from b
   where public.param('fat_resolver_todos') = 1 or cardinality(b.mot) > 0 or b.desconto
   order by abs(coalesce(b.valor_novo, 0) - coalesce(b.valor_anterior, 0)) desc, coalesce(b.valor_novo, 0) desc, b.contrato
$$;

revoke all on function public._contrato_movimentacao(text, text, text) from public, anon, authenticated;
revoke all on function public.fat_andamento_revisa_movimentacoes() from public, anon, authenticated;
grant execute on function public.contrato_movimentacao_revisar(text), public.fn_fat_resolver_fila(date) to authenticated;
notify pgrst, 'reload schema';
select public.registrar_versao(189, 'movimentacao_do_contrato_a_revisar');

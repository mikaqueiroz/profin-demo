-- ProFin — atualização 0144 (Cancelar serviços do contrato e reativar). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0144 — Cancelar serviços do contrato (e reativar).
-- Antes só dava para RETIRAR do contrato o serviço que ainda não tinha unidades (apaga o cadastro); serviço com itens nas unidades era editado um a um no cálculo de faturamento.
-- Agora o serviço do contrato pode ser CANCELADO de uma vez, com data e motivo da lista do Financeiro, mantendo o histórico:
--   • os itens do serviço nas unidades (inclusive kits) passam a INATIVO (desde a 0098 o item só é ATIVO ou INATIVO), com a data, o motivo e a observação do cancelamento (o histórico do item registra quem e quando); só ATIVO cobra, então param de entrar no cálculo;
--   • a linha do serviço no modelo do contrato (contrato_servicos) é retirada, guardada numa foto para poder reativar;
--   • contrato_servico_cancelamentos guarda o registro (data, motivo, observação, quem, itens e o status anterior de cada um);
--   • contrato_servico_reativar(id) devolve o serviço (modelo e itens, cada item ao status que tinha) se ninguém lançou o serviço de novo nesse meio tempo;
--   • fn_contrato_servicos_cancelados(contrato) lista os cancelados (e os reativados) para a ficha.
-- A data do cancelamento é hoje ou anterior (o serviço deixa de ser cobrado a partir do próximo cálculo). Pode ser rodado de novo sem erro.

create table if not exists public.contrato_servico_cancelamentos (
  id             bigint generated always as identity primary key,
  contrato       text not null references public.contratos (numero) on delete cascade,
  codigo_produto text not null,
  produto        text,
  cancelado_em   date not null,
  motivo         text not null,
  observacao     text,
  modelo         jsonb,                                  -- foto da linha do modelo do contrato (contrato_servicos) que foi retirada
  itens          jsonb not null default '[]'::jsonb,     -- [{id, status}] itens das unidades cancelados, com o status que tinham
  criado_em      timestamptz not null default now(),
  criado_por     uuid default auth.uid(),
  reativado_em   timestamptz,
  reativado_por  uuid
);
create index if not exists ix_servico_cancel_contrato on public.contrato_servico_cancelamentos (contrato, codigo_produto);
alter table public.contrato_servico_cancelamentos enable row level security;
drop policy if exists contrato_servico_cancelamentos_select on public.contrato_servico_cancelamentos;
create policy contrato_servico_cancelamentos_select on public.contrato_servico_cancelamentos for select to authenticated using ((select public.is_member()));
grant select on public.contrato_servico_cancelamentos to authenticated;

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
  return jsonb_build_object('id', v_id, 'itens', jsonb_array_length(v_itens), 'modelo', v_modelo is not null);
end $$;

create or replace function public.contrato_servico_reativar(p_id bigint) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  c public.contrato_servico_cancelamentos; x jsonb; v_cols text; v_n int := 0;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para reativar serviços do contrato.' using errcode = '42501'; end if;
  select * into c from public.contrato_servico_cancelamentos where id = p_id;
  if not found then raise exception 'Cancelamento não encontrado.'; end if;
  if c.reativado_em is not null then raise exception 'Este serviço já foi reativado.'; end if;
  if exists (select 1 from public.contrato_servicos s where s.contrato = c.contrato and s.codigo_produto = c.codigo_produto)
     or exists (select 1 from public.fat_itens i where i.contrato = c.contrato and i.codigo_produto = c.codigo_produto and i.status = 'ATIVO') then
    raise exception 'O serviço % já foi lançado de novo neste contrato: não dá para reativar o cancelado.', c.codigo_produto;
  end if;
  if c.modelo is not null then
    select string_agg(quote_ident(column_name), ', ' order by ordinal_position) into v_cols from information_schema.columns where table_schema = 'public' and table_name = 'contrato_servicos' and column_name <> 'id';
    execute format('insert into public.contrato_servicos (%s) select %s from jsonb_populate_record(null::public.contrato_servicos, $1)', v_cols, v_cols) using (c.modelo - 'id');
  end if;
  for x in select e from jsonb_array_elements(c.itens) e loop
    update public.fat_itens set status = coalesce(x ->> 'status', 'ATIVO'), cancelamento_data = null, cancelamento_motivo = null, cancelamento_obs = null, editado_em = now(), editado_por = auth.uid()
     where id = (x ->> 'id')::bigint and status = 'INATIVO' and cancelamento_data = c.cancelado_em;
    v_n := v_n + 1;
  end loop;
  update public.contrato_servico_cancelamentos set reativado_em = now(), reativado_por = auth.uid() where id = p_id;
  return jsonb_build_object('itens', v_n, 'modelo', c.modelo is not null);
end $$;

create or replace function public.fn_contrato_servicos_cancelados(p_numero text)
returns table (id bigint, codigo_produto text, produto text, cancelado_em date, motivo text, observacao text, itens int, modelo boolean, criado_em timestamptz, por text, reativado_em timestamptz)
language sql stable as $$
  select c.id, c.codigo_produto, c.produto, c.cancelado_em, c.motivo, c.observacao, jsonb_array_length(c.itens)::int, c.modelo is not null, c.criado_em, p.nome, c.reativado_em
    from public.contrato_servico_cancelamentos c left join public.profiles p on p.id = c.criado_por
   where c.contrato = p_numero
   order by (c.reativado_em is not null), c.cancelado_em desc, c.id desc
$$;

grant execute on function public.contrato_servico_cancelar(text, text, date, text, text), public.contrato_servico_reativar(bigint), public.fn_contrato_servicos_cancelados(text) to authenticated;

notify pgrst, 'reload schema';
select public.registrar_versao(144, 'contrato_servico_cancelar');

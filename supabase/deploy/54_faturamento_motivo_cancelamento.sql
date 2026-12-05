-- ProFin — atualização 0054 (faturamento: motivo de cancelamento como campo do cadastro, com a lista do Financeiro). Para bancos que JÁ rodaram 0053. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0054 — Faturamento: motivo de cancelamento como campo do cadastro (lista do Financeiro) e regra de cobrança por status e modo.
-- Lista de motivos: Encerramento da operação · Término do contrato · Redução de custos · Redução de Kit aferidor · Insatisfação com o produto · Desistência do produto.
-- Ao mudar um item para INATIVO ou CANCELADO, o editor pede motivo, data e observação; o motivo entra no histórico do contratado (aba Mudanças do cadastro).
-- Regra de cobrança por status (tabela de definições do Financeiro): cobra só ATIVO; INATIVO, IMPLANTAÇÃO, APOIO, SUSPENSO e CANCELADO não cobram;
-- EM TESTES “incide” na conferência (entra na base e nas exceções) mas NÃO gera valor. Por modo: SEM COBRANÇA não cobra; os demais cobram.
-- Pode ser rodado de novo sem erro.

create table if not exists public.fat_motivos_cancelamento (
  motivo     text primary key,
  ordem      int not null default 0,
  ativo      boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.fat_motivos_cancelamento enable row level security;
drop policy if exists fat_motivos_cancelamento_select on public.fat_motivos_cancelamento;
create policy fat_motivos_cancelamento_select on public.fat_motivos_cancelamento for select to authenticated using ((select public.is_member()));
drop policy if exists fat_motivos_cancelamento_write on public.fat_motivos_cancelamento;
create policy fat_motivos_cancelamento_write on public.fat_motivos_cancelamento for all to authenticated using ((select public.has_role('admin'))) with check ((select public.has_role('admin')));
insert into public.fat_motivos_cancelamento (motivo, ordem) values
  ('Encerramento da operação', 1), ('Término do contrato', 2), ('Redução de custos', 3), ('Redução de KIt aferidor', 4), ('Insatisfação com o produto', 5), ('Desistência do produto', 6)
on conflict (motivo) do nothing;

-- Edição do cadastro: aceita o cancelamento (data, motivo da lista e observação)
create or replace function public.fat_atualizar_item(p_id bigint, p_campos jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare r public.fat_itens;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para corrigir o cadastro do faturamento.' using errcode = '42501'; end if;
  r := jsonb_populate_record(null::public.fat_itens, p_campos);
  if p_campos ? 'cancelamento_motivo' and nullif(trim(coalesce(r.cancelamento_motivo, '')), '') is not null
     and not exists (select 1 from public.fat_motivos_cancelamento m where m.motivo = trim(r.cancelamento_motivo) and m.ativo)
     and trim(r.cancelamento_motivo) is distinct from (select i.cancelamento_motivo from public.fat_itens i where i.id = p_id) then
    raise exception 'Motivo de cancelamento inválido: %. Use um motivo da lista.', r.cancelamento_motivo;
  end if;
  update public.fat_itens i set
    status = case when p_campos ? 'status' then r.status else i.status end,
    modo = case when p_campos ? 'modo' then r.modo else i.modo end,
    projeto_omie = case when p_campos ? 'projeto_omie' then r.projeto_omie else i.projeto_omie end,
    contrato = case when p_campos ? 'contrato' then r.contrato else i.contrato end,
    codigo_produto = case when p_campos ? 'codigo_produto' then r.codigo_produto else i.codigo_produto end,
    produto = case when p_campos ? 'produto' then r.produto else i.produto end,
    inicio_cobranca = case when p_campos ? 'inicio_cobranca' then r.inicio_cobranca else i.inicio_cobranca end,
    valor_fixo = case when p_campos ? 'valor_fixo' then r.valor_fixo else i.valor_fixo end,
    placa_fixo = case when p_campos ? 'placa_fixo' then r.placa_fixo else i.placa_fixo end,
    fx1_qtd = case when p_campos ? 'fx1_qtd' then r.fx1_qtd else i.fx1_qtd end, fx1_valor = case when p_campos ? 'fx1_valor' then r.fx1_valor else i.fx1_valor end,
    fx2_qtd = case when p_campos ? 'fx2_qtd' then r.fx2_qtd else i.fx2_qtd end, fx2_valor = case when p_campos ? 'fx2_valor' then r.fx2_valor else i.fx2_valor end,
    fx3_qtd = case when p_campos ? 'fx3_qtd' then r.fx3_qtd else i.fx3_qtd end, fx3_valor = case when p_campos ? 'fx3_valor' then r.fx3_valor else i.fx3_valor end,
    fx4_qtd = case when p_campos ? 'fx4_qtd' then r.fx4_qtd else i.fx4_qtd end, fx4_valor = case when p_campos ? 'fx4_valor' then r.fx4_valor else i.fx4_valor end,
    fx5_qtd = case when p_campos ? 'fx5_qtd' then r.fx5_qtd else i.fx5_qtd end, fx5_valor = case when p_campos ? 'fx5_valor' then r.fx5_valor else i.fx5_valor end,
    kit_valor = case when p_campos ? 'kit_valor' then r.kit_valor else i.kit_valor end, kit_qtd = case when p_campos ? 'kit_qtd' then r.kit_qtd else i.kit_qtd end,
    soma_grupo = case when p_campos ? 'soma_grupo' then coalesce(r.soma_grupo, false) else i.soma_grupo end,
    desconto_pct = case when p_campos ? 'desconto_pct' then r.desconto_pct else i.desconto_pct end,
    desconto_inicio = case when p_campos ? 'desconto_inicio' then r.desconto_inicio else i.desconto_inicio end,
    desconto_fim = case when p_campos ? 'desconto_fim' then r.desconto_fim else i.desconto_fim end,
    observacao = case when p_campos ? 'observacao' then r.observacao else i.observacao end,
    cancelamento_data = case when p_campos ? 'cancelamento_data' then r.cancelamento_data else i.cancelamento_data end,
    cancelamento_motivo = case when p_campos ? 'cancelamento_motivo' then nullif(trim(coalesce(r.cancelamento_motivo, '')), '') else i.cancelamento_motivo end,
    cancelamento_obs = case when p_campos ? 'cancelamento_obs' then nullif(trim(coalesce(r.cancelamento_obs, '')), '') else i.cancelamento_obs end,
    revisado = case when p_campos ? 'revisado' then coalesce(r.revisado, false) else i.revisado end,
    editado_em = now(), editado_por = auth.uid()
   where i.id = p_id;
  if not found then raise exception 'Item % não encontrado.', p_id; end if;
end $$;

-- Histórico: o motivo e a data do cancelamento passam a ser registrados
create or replace function public.fat_itens_historico_trg() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  campos text[] := array['status', 'modo', 'projeto_omie', 'contrato', 'codigo_produto', 'produto', 'inicio_cobranca', 'valor_fixo', 'placa_fixo',
    'fx1_qtd', 'fx1_valor', 'fx2_qtd', 'fx2_valor', 'fx3_qtd', 'fx3_valor', 'fx4_qtd', 'fx4_valor', 'fx5_qtd', 'fx5_valor', 'kit_valor', 'kit_qtd',
    'soma_grupo', 'desconto_pct', 'desconto_inicio', 'desconto_fim', 'cancelamento_data', 'cancelamento_motivo'];
  n jsonb := to_jsonb(new); o jsonb; m jsonb; v_origem text; v_nome text;
begin
  if tg_op = 'INSERT' then
    if new.origem <> 'profin' then return null; end if;   -- a carga da planilha não gera histórico; só o que entra pelo ProFin
    select p.nome into v_nome from public.profiles p where p.id = auth.uid();
    select coalesce(jsonb_object_agg(k, jsonb_build_object('de', null, 'para', n -> k)), '{}'::jsonb) into m
      from unnest(campos) k where n -> k is not null and n -> k <> 'null'::jsonb and not (k = 'soma_grupo' and (n -> k) = 'false'::jsonb);
    insert into public.fat_itens_historico (item_id, por, por_nome, origem, acao, mudancas) values (new.id, auth.uid(), v_nome, 'profin', 'criado', m);
    return null;
  end if;
  o := to_jsonb(old);
  select coalesce(jsonb_object_agg(k, jsonb_build_object('de', o -> k, 'para', n -> k)), '{}'::jsonb) into m
    from unnest(campos) k where (o -> k) is distinct from (n -> k);
  if m = '{}'::jsonb then return null; end if;
  select p.nome into v_nome from public.profiles p where p.id = auth.uid();
  v_origem := case when new.editado_em is distinct from old.editado_em then 'profin' else 'importacao' end;
  insert into public.fat_itens_historico (item_id, por, por_nome, origem, acao, mudancas) values (new.id, auth.uid(), v_nome, v_origem, 'alterado', m);
  return null;
end $$;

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

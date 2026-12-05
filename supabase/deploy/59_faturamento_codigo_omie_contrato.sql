-- ProFin — atualização 0059 (faturamento: código do Omie = número do contrato ano/xxxxx; cadastro só com ATIVO e SUSPENSO). Para bancos que JÁ rodaram 0058. Pode ser rodado de novo sem erro.
-- ATENÇÃO: ao rodar, os itens IMPLANTAÇÃO, APOIO e EM TESTES (e INATIVO/CANCELADO que sobraram) são arquivados em fat_itens_removidos e apagados do cadastro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0059 — Faturamento: o “código do Omie” da empresa é o número do contrato (ano/xxxxx) e o cadastro fica só com ATIVO e SUSPENSO.
--  1) fat_empresa_omie_salvar passa a exigir um contrato que exista nos contratos importados do Omie (formato 2026/00123); o cliente e o CNPJ vêm do contrato.
--     Uma empresa pode ter vários códigos (contratos). fn_fat_empresas devolve também a situação de cada contrato.
--  2) Além de INATIVO e CANCELADO, saem do cadastro IMPLANTAÇÃO, APOIO e EM TESTES (por enquanto): fat_remover_inativos arquiva em fat_itens_removidos e apaga
--     (ficam os que cobraram no último ciclo calculado até o próximo fechar) e a importação da BASE não traz mais esses status.
-- Pode ser rodado de novo sem erro.

create or replace function public.fat_empresa_omie_salvar(p_cod_empresa int, p_codigo_omie text, p_cnpj text default null, p_observacao text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_cnpj text;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para vincular empresas ao Omie.' using errcode = '42501'; end if;
  p_codigo_omie := nullif(trim(coalesce(p_codigo_omie, '')), '');
  if p_cod_empresa is null then raise exception 'Informe o código da empresa.'; end if;
  if p_codigo_omie is null then raise exception 'Informe o código do Omie (número do contrato, ano/xxxxx).'; end if;
  select k.cnpj into v_cnpj from public.contratos k where k.numero = p_codigo_omie;
  if not found then raise exception 'O código do Omie % não está nos contratos importados (formato ano/xxxxx, como 2026/00123). Importe o relatório de serviços ou confira o número.', p_codigo_omie; end if;
  insert into public.fat_empresa_omie (cod_empresa, codigo_omie, cnpj, observacao, criado_por) values (p_cod_empresa, p_codigo_omie, v_cnpj, nullif(trim(coalesce(p_observacao, '')), ''), auth.uid())
  on conflict (cod_empresa, codigo_omie) do update set cnpj = excluded.cnpj, observacao = excluded.observacao;
end $$;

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
         coalesce((select jsonb_agg(jsonb_build_object('codigo_omie', o.codigo_omie, 'cnpj', coalesce(k.cnpj, o.cnpj), 'cliente', coalesce(cl.nome_fantasia, cl.razao_social), 'situacao', k.situacao, 'observacao', o.observacao) order by o.codigo_omie)
                     from public.fat_empresa_omie o left join public.contratos k on k.numero = o.codigo_omie left join public.clientes cl on cl.cnpj = coalesce(k.cnpj, o.cnpj) where o.cod_empresa = e.cod_empresa), '[]'::jsonb)
    from emp e
   order by e.empresa, e.cod_empresa
$$;

create or replace function public.importar_fat_itens(p_linhas jsonb, p_arquivo text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_n int; v_novos int; v_pulados int; v_ign int;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para importar o cadastro do faturamento.' using errcode = '42501'; end if;
  if p_linhas is null or jsonb_typeof(p_linhas) <> 'array' or jsonb_array_length(p_linhas) = 0 then raise exception 'O lote do cadastro está vazio.'; end if;
  select count(*) into v_n from jsonb_array_elements(p_linhas);
  select count(*) into v_novos from jsonb_to_recordset(p_linhas) as x(chave text, status text) where not exists (select 1 from public.fat_itens i where i.chave = x.chave) and upper(coalesce(x.status, '')) not in ('INATIVO', 'CANCELADO', 'IMPLANTAÇÃO', 'IMPLANTACAO', 'APOIO', 'EM TESTES');
  select count(*) into v_ign from jsonb_to_recordset(p_linhas) as x(chave text, status text) where not exists (select 1 from public.fat_itens i where i.chave = x.chave) and upper(coalesce(x.status, '')) in ('INATIVO', 'CANCELADO', 'IMPLANTAÇÃO', 'IMPLANTACAO', 'APOIO', 'EM TESTES');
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
   where not (upper(coalesce(x.status, '')) in ('INATIVO', 'CANCELADO', 'IMPLANTAÇÃO', 'IMPLANTACAO', 'APOIO', 'EM TESTES') and not exists (select 1 from public.fat_itens e where e.chave = x.chave))   -- só ATIVO e SUSPENSO entram; quem já está no cadastro continua sendo atualizado (é assim que vira inativo)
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

create or replace function public.fat_remover_inativos() returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_ult date; v_rem int; v_ficam int;
begin
  if auth.uid() is not null and not public.has_role('admin') then raise exception 'Só o administrador remove os itens inativos e cancelados.' using errcode = '42501'; end if;
  select max(competencia) into v_ult from public.fat_linhas;
  with alvo as (
    select i.id from public.fat_itens i
     where i.status in ('INATIVO', 'CANCELADO', 'IMPLANTAÇÃO', 'IMPLANTACAO', 'APOIO', 'EM TESTES')
       and not exists (select 1 from public.fat_linhas l where l.item_id = i.id and v_ult is not null and l.competencia >= (v_ult - interval '1 month')::date and (l.cobra or coalesce(l.valor_ant, 0) > 0))),
  arq as (
    insert into public.fat_itens_removidos (id, removido_por, motivo, item)
    select i.id, auth.uid(), 'Item ' || lower(i.status) || ' removido do cadastro (só ATIVO e SUSPENSO ficam)', to_jsonb(i) from public.fat_itens i join alvo a on a.id = i.id
    on conflict (id) do nothing returning id),
  del as (delete from public.fat_itens i using alvo a where a.id = i.id returning i.id)
  select count(*) into v_rem from del;
  select count(*) into v_ficam from public.fat_itens where status in ('INATIVO', 'CANCELADO', 'IMPLANTAÇÃO', 'IMPLANTACAO', 'APOIO', 'EM TESTES');
  return jsonb_build_object('removidos', v_rem, 'mantidos_ate_o_proximo_ciclo', v_ficam);
end $$;

-- Limpeza: só ATIVO e SUSPENSO ficam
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

-- ProFin — atualização 0083 (valor fixo: uma vez no contrato ou em cada unidade). Para bancos que JÁ rodaram 0082. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0083 — Valor fixo: cobrar UMA VEZ no contrato ou POR UNIDADE.
-- O VALOR FIXO é constante: pode valer uma vez para o contrato e serviço (ex.: R$ 299,00 no contrato todo) ou uma vez em cada unidade (ex.: 4 unidades × R$ 158,85).
-- O cálculo já sabe fazer os dois (itens do serviço marcados como grupo — soma_grupo — cobram uma vez, com o valor no item de referência); a tela passa a escolher.
-- Para o modelo do contrato (cadastro sem unidades): contrato_servicos.valor_fixo_por_unidade (padrão: uma vez no contrato); ao aplicar o modelo aos itens das unidades, o valor fixo
-- “uma vez” nasce só na primeira unidade, marcado como grupo; “por unidade” nasce em todas.
-- Pode ser rodado de novo sem erro.

alter table public.contrato_servicos add column if not exists valor_fixo_por_unidade boolean not null default false;

create or replace function public._contrato_servico_gravar(p_contrato text, s jsonb, p_dpct numeric, p_dini date, p_dfim date) returns void
language plpgsql security definer set search_path = public as $$
declare
  v_cod text := upper(nullif(trim(coalesce(s ->> 'codigo_produto', '')), '')); v_modo text := upper(nullif(trim(coalesce(s ->> 'modo', '')), ''));
  n numeric := nullif(s ->> 'fx1_valor', '')::numeric; v_pf numeric := nullif(s ->> 'placa_fixo', '')::numeric; v_vf numeric := nullif(s ->> 'valor_fixo', '')::numeric;
begin
  if v_modo is null then raise exception 'Escolha o modo de cobrança de cada serviço.'; end if;
  if v_cod is null and v_modo <> 'SEM COBRANÇA' then raise exception 'Informe o código do serviço (SRV) de cada serviço.'; end if;
  v_cod := coalesce(v_cod, 'SEM-SRV');
  if v_modo = 'POR KIT' then
    if s -> 'kits' is null or jsonb_typeof(s -> 'kits') <> 'array' or jsonb_array_length(s -> 'kits') = 0 then raise exception 'Informe o valor e a quantidade de kits do serviço %.', v_cod; end if;
    perform public.fat_kits_contrato_definir(p_contrato, v_cod, nullif(trim(coalesce(s ->> 'produto', '')), ''), s -> 'kits');
    return;
  end if;
  if v_modo = 'VALOR FIXO' and coalesce(v_vf, 0) <= 0 then raise exception 'Informe o valor fixo do serviço %.', v_cod; end if;
  if v_modo = 'PLACA-FIXO' and coalesce(v_pf, 0) <= 0 then raise exception 'Informe o valor por placa do serviço %.', v_cod; end if;
  if v_modo = 'PLACA-FAIXA' and (nullif(s ->> 'fx1_qtd', '') is null or n is null) then raise exception 'Informe as faixas de cobrança (piso e valor por placa) do serviço %.', v_cod; end if;
  insert into public.contrato_servicos (contrato, codigo_produto, produto, modo, valor_fixo, placa_fixo, fx1_qtd, fx1_valor, fx2_qtd, fx2_valor, fx3_qtd, fx3_valor, fx4_qtd, fx4_valor, fx5_qtd, fx5_valor,
         faixa_modo, faixa1_por_placa, faixa_por_unidade, valor_fixo_por_unidade, desconto_pct, desconto_inicio, desconto_fim, observacao, criado_por)
  values (p_contrato, v_cod, nullif(trim(coalesce(s ->> 'produto', '')), ''), v_modo, v_vf, v_pf,
          nullif(s ->> 'fx1_qtd', '')::numeric, n, nullif(s ->> 'fx2_qtd', '')::numeric, nullif(s ->> 'fx2_valor', '')::numeric, nullif(s ->> 'fx3_qtd', '')::numeric, nullif(s ->> 'fx3_valor', '')::numeric,
          nullif(s ->> 'fx4_qtd', '')::numeric, nullif(s ->> 'fx4_valor', '')::numeric, nullif(s ->> 'fx5_qtd', '')::numeric, nullif(s ->> 'fx5_valor', '')::numeric,
          case when upper(coalesce(s ->> 'faixa_modo', '')) = 'ADICIONAL' then 'ADICIONAL' else 'SUBSTITUI' end, coalesce((s ->> 'faixa1_por_placa')::boolean, false), coalesce((s ->> 'faixa_por_unidade')::boolean, false), coalesce((s ->> 'valor_fixo_por_unidade')::boolean, false),
          coalesce(nullif(s ->> 'desconto_pct', '')::numeric, p_dpct), coalesce(nullif(s ->> 'desconto_inicio', '')::date, p_dini), coalesce(nullif(s ->> 'desconto_fim', '')::date, p_dfim),
          nullif(trim(coalesce(s ->> 'observacao', '')), ''), auth.uid())
  on conflict (contrato, codigo_produto) do update set produto = excluded.produto, modo = excluded.modo, valor_fixo = excluded.valor_fixo, placa_fixo = excluded.placa_fixo,
    fx1_qtd = excluded.fx1_qtd, fx1_valor = excluded.fx1_valor, fx2_qtd = excluded.fx2_qtd, fx2_valor = excluded.fx2_valor, fx3_qtd = excluded.fx3_qtd, fx3_valor = excluded.fx3_valor,
    fx4_qtd = excluded.fx4_qtd, fx4_valor = excluded.fx4_valor, fx5_qtd = excluded.fx5_qtd, fx5_valor = excluded.fx5_valor, faixa_modo = excluded.faixa_modo, faixa1_por_placa = excluded.faixa1_por_placa,
    faixa_por_unidade = excluded.faixa_por_unidade, valor_fixo_por_unidade = excluded.valor_fixo_por_unidade, desconto_pct = excluded.desconto_pct, desconto_inicio = excluded.desconto_inicio, desconto_fim = excluded.desconto_fim, observacao = excluded.observacao;
end $$;

create or replace function public.fat_contrato_aplicar_servicos(p_contrato text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  t record; u record; v_novos jsonb; v_primeira boolean; v_cri int := 0; v_srv int := 0; v_tem boolean; v_emp text; v_uni text; v_item jsonb;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para alterar contratos.' using errcode = '42501'; end if;
  for t in select * from public.contrato_servicos where contrato = p_contrato order by id loop
    v_novos := '[]'::jsonb; v_primeira := true;
    -- valor fixo cobra uma vez por contrato: só entra na primeira unidade (a menos que já exista item do serviço no contrato)
    v_tem := exists (select 1 from public.fat_itens i where i.contrato = p_contrato and i.codigo_produto = t.codigo_produto and i.status in ('ATIVO', 'SUSPENSO'));
    for u in select x.cod_empresa, x.cod_unidade from (
               select l.cod_empresa, l.cod_unidade from public.fat_unidade_contrato l where l.contrato = p_contrato
               union select i.cod_empresa, i.cod_unidade from public.fat_itens i where i.contrato = p_contrato and i.status in ('ATIVO', 'SUSPENSO') and i.cod_unidade is not null) x
              order by x.cod_unidade loop
      if exists (select 1 from public.fat_itens i where i.contrato = p_contrato and i.codigo_produto = t.codigo_produto and i.cod_empresa = u.cod_empresa and i.cod_unidade = u.cod_unidade and i.status in ('ATIVO', 'SUSPENSO')) then continue; end if;
      if t.modo = 'VALOR FIXO' and v_tem and not t.valor_fixo_por_unidade then continue; end if;   -- valor fixo constante: uma vez no contrato (a menos que seja por unidade)
      select max(i.empresa), max(i.unidade) into v_emp, v_uni from public.fat_itens i where i.cod_empresa = u.cod_empresa and i.cod_unidade = u.cod_unidade;
      if v_emp is null or v_uni is null then select max(s.empresa), max(s.unidade) into v_emp, v_uni from public.fat_uso s where s.cod_empresa = u.cod_empresa and s.cod_unidade = u.cod_unidade; end if;
      v_item := jsonb_build_object('cod_empresa', u.cod_empresa, 'cod_unidade', u.cod_unidade, 'empresa', v_emp, 'unidade', v_uni, 'contrato', p_contrato, 'status', 'ATIVO', 'modo', t.modo,
                  'codigo_produto', t.codigo_produto, 'produto', t.produto, 'faixa_modo', t.faixa_modo, 'faixa_por_unidade', t.faixa_por_unidade, 'faixa1_por_placa', t.faixa1_por_placa, 'soma_grupo', (t.modo = 'VALOR FIXO' and not t.valor_fixo_por_unidade),
                  'desconto_pct', t.desconto_pct, 'desconto_inicio', t.desconto_inicio, 'desconto_fim', t.desconto_fim, 'observacao', t.observacao);
      -- faixa por soma de placas: o preço fica no primeiro item e os demais só entram na soma
      if t.modo <> 'PLACA-FAIXA' or t.faixa_por_unidade or v_primeira then
        v_item := v_item || jsonb_build_object('valor_fixo', t.valor_fixo, 'placa_fixo', t.placa_fixo, 'fx1_qtd', t.fx1_qtd, 'fx1_valor', t.fx1_valor, 'fx2_qtd', t.fx2_qtd, 'fx2_valor', t.fx2_valor,
                   'fx3_qtd', t.fx3_qtd, 'fx3_valor', t.fx3_valor, 'fx4_qtd', t.fx4_qtd, 'fx4_valor', t.fx4_valor, 'fx5_qtd', t.fx5_qtd, 'fx5_valor', t.fx5_valor);
      end if;
      if v_emp is null or v_uni is null then continue; end if;   -- sem nome da empresa/unidade (ainda não veio no consolidado): fica para depois
      v_novos := v_novos || jsonb_build_array(v_item); v_primeira := false;
      if t.modo = 'VALOR FIXO' and not t.valor_fixo_por_unidade then v_tem := true; end if;
    end loop;
    if jsonb_array_length(v_novos) > 0 then perform public.fat_criar_itens(v_novos); v_cri := v_cri + jsonb_array_length(v_novos); v_srv := v_srv + 1; end if;
  end loop;
  return jsonb_build_object('itens_criados', v_cri, 'servicos', v_srv);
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
do $$ begin revoke execute on function public.fat_itens_projeto_contrato_trg() from authenticated; exception when undefined_function then null; end $$;
revoke execute on function public.casos_titulos_trg() from authenticated;
revoke execute on function public._contrato_servico_gravar(text, jsonb, numeric, date, date) from authenticated;
revoke execute on function public._contrato_implantacao_sync(text) from authenticated;

revoke execute on function public.contratos_situacao_trg() from authenticated;

revoke execute on function public._contrato_servico_gravar(text, jsonb, numeric, date, date) from authenticated;
revoke execute on function public._contrato_implantacao_sync(text) from authenticated;
revoke execute on function public.contratos_situacao_trg() from authenticated;

notify pgrst, 'reload schema';

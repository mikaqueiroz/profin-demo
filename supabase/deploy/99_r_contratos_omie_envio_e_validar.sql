-- ProFin — atualização 0116 (contratos: envio ao Omie, itens a validar e lançamento dos clientes e serviços do relatório Contratos por Serviço do Omie). Para bancos que JÁ rodaram 0115. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0116 — Contratos: envio ao Omie, sinais de “validar” e carga do relatório “Contratos por Serviço” do Omie.
--   • contratos.origem (omie | profin) e contratos.omie_planilha_em: contrato criado no ProFin fica PENDENTE de envio ao Omie até a planilha ser marcada como enviada;
--   • contratos_omie_marcar(números, enviado)  marca ou desmarca contratos como enviados ao Omie;
--   • fn_contratos_omie_envio()  origem, envio e quantidade de itens a validar de cada contrato (a lista de Contratos junta por número);
--   • contrato_servico_validar  o que falta conferir em cada serviço lançado por importação (motivo por contrato e serviço); clientes.validar_motivo faz o mesmo no cliente;
--   • fn_contrato_validar(contrato) e contrato_validar_resolver(contrato, serviço)  lista e dá baixa nos itens a validar;
--   • servicos_omie_importar(linhas, aplicar)  lança clientes e serviços do relatório “Contratos por Serviço” do Omie (CNPJ, descrição, código SRV e valor da linha). Com aplicar = falso só simula.
-- Como o relatório não traz o número do contrato, a ligação é pelo CNPJ: cliente com UM contrato ativo recebe os serviços; sem contrato ativo ou com mais de um vai para a lista de pendências.
-- Serviço que o contrato já tem (no modelo ou nas unidades) não é alterado. O que o relatório não informa (placa adicional, quantidade de kits, “por placa ou fixo”) entra com o motivo em “validar”.
-- Pode ser rodado de novo sem erro.

alter table public.contratos add column if not exists origem text not null default 'omie';
alter table public.contratos drop constraint if exists contratos_origem_check;
alter table public.contratos add constraint contratos_origem_check check (origem in ('omie', 'profin'));
alter table public.contratos add column if not exists omie_planilha_em timestamptz;
alter table public.clientes add column if not exists validar_motivo text;

create table if not exists public.contrato_servico_validar (
  contrato        text not null references public.contratos (numero) on delete cascade,
  codigo_produto  text not null,
  motivo          text not null,
  criado_em       timestamptz not null default now(),
  criado_por      uuid,
  primary key (contrato, codigo_produto)
);
alter table public.contrato_servico_validar enable row level security;
drop policy if exists contrato_servico_validar_select on public.contrato_servico_validar;
create policy contrato_servico_validar_select on public.contrato_servico_validar for select to authenticated using ((select public.is_member()));
grant select on public.contrato_servico_validar to authenticated;

-- contrato cadastrado no ProFin passa a nascer com origem 'profin'
create or replace function public.contrato_cadastrar(p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_num text := nullif(trim(coalesce(p ->> 'numero', '')), ''); v_nome text := nullif(trim(coalesce(p ->> 'nome', '')), ''); v_cnpj text := regexp_replace(coalesce(p ->> 'cnpj', ''), '\D', '', 'g');
  v_sit text := coalesce(nullif(trim(coalesce(p ->> 'situacao', '')), ''), 'Ativo'); v_ini date := nullif(p ->> 'vigencia_inicial', '')::date; v_fim date := nullif(p ->> 'vigencia_final', '')::date;
  v_proj text := nullif(trim(coalesce(p ->> 'projeto_omie', '')), ''); v_ind text := nullif(trim(coalesce(p ->> 'indice', '')), ''); v_mod text := nullif(trim(coalesce(p ->> 'modelo_renovacao', '')), '');
  v_dpct numeric := nullif(p ->> 'desconto_pct', '')::numeric; v_dini date := nullif(p ->> 'desconto_inicio', '')::date; v_dfim date := nullif(p ->> 'desconto_fim', '')::date;
  v_fid int := nullif(p ->> 'fidelidade_meses', '')::int; v_fini date := nullif(p ->> 'fidelidade_inicio', '')::date;
  v_impv numeric := nullif(p ->> 'implantacao_valor', '')::numeric; v_impd date := nullif(p ->> 'implantacao_faturar_em', '')::date; v_cini date := nullif(p ->> 'cobranca_inicio', '')::date;
  s jsonb; v_n int := 0;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para cadastrar contratos.' using errcode = '42501'; end if;
  if v_num is null then raise exception 'Informe o código do Omie (nº do contrato).'; end if;
  if v_nome is null then raise exception 'Informe o nome do cliente.'; end if;
  if v_cnpj !~ '^\d{11}(\d{3})?$' then raise exception 'Informe o CNPJ (14 dígitos) ou CPF (11 dígitos) do cliente: é por ele que o contrato se liga ao cliente.'; end if;
  if v_sit not in ('Ativo', 'Suspenso', 'Cancelado') then raise exception 'Status inválido: use Ativo, Suspenso ou Cancelado.'; end if;
  if v_ini is null or v_fim is null then raise exception 'Informe a vigência inicial e a final.'; end if;
  if v_fim < v_ini then raise exception 'A vigência final não pode ser antes da inicial.'; end if;
  if v_proj is null or not public.fat_projeto_valido(v_proj) then raise exception 'Escolha o projeto no Omie (Constante, Variavel, Pre Nota, Validação ou Projeto 30-).'; end if;
  if v_ind is null or v_ind not in ('IGP-M', 'IPCA', 'INPC', 'IPC', 'Sem índice') then raise exception 'Escolha o índice de reajuste aplicado.'; end if;
  if v_mod is null or v_mod not in ('Automática', 'Aditivo') then raise exception 'Escolha o tipo de renovação (Automática ou Aditivo).'; end if;
  if v_cini is null then raise exception 'Informe quando começa a cobrança recorrente (mensalidade).'; end if;
  if coalesce(v_impv, 0) < 0 then raise exception 'O valor da implantação não pode ser negativo.'; end if;
  if coalesce(v_impv, 0) > 0 and v_impd is null then raise exception 'Informe a data em que a implantação será faturada.'; end if;
  if v_fid is null or v_fid < 0 or v_fid > 120 then raise exception 'Informe a fidelidade do cliente em meses (0 = sem fidelidade).'; end if;
  if v_dpct is not null and (v_dpct <= 0 or v_dpct > 1) then raise exception 'O desconto deve estar entre 0 e 100%%.'; end if;
  if p -> 'servicos' is null or jsonb_typeof(p -> 'servicos') <> 'array' or jsonb_array_length(p -> 'servicos') = 0 then raise exception 'Informe ao menos um serviço com o valor da cobrança.'; end if;
  if exists (select 1 from public.contratos where numero = v_num) then raise exception 'O contrato % já está cadastrado.', v_num; end if;

  insert into public.clientes (cnpj, razao_social) values (v_cnpj, v_nome) on conflict (cnpj) do nothing;
  insert into public.contratos (numero, cnpj, situacao, dia_faturamento, vigencia_inicial, vigencia_final, valor_mensal, tipo_faturamento, periodicidade_meses, vendedor, observacoes, fidelidade_meses, fidelidade_inicio, implantacao_valor, implantacao_faturar_em, cobranca_inicio)
  values (v_num, v_cnpj, v_sit, nullif(p ->> 'dia_faturamento', '')::int, v_ini, v_fim, coalesce(nullif(p ->> 'valor_mensal', '')::numeric, 0), nullif(trim(coalesce(p ->> 'tipo_faturamento', '')), ''),
          coalesce(nullif(p ->> 'periodicidade_meses', '')::int, 1), nullif(trim(coalesce(p ->> 'vendedor', '')), ''), nullif(trim(coalesce(p ->> 'observacoes', '')), ''), v_fid, case when v_fid > 0 then coalesce(v_fini, v_ini) end,
          coalesce(v_impv, 0), case when coalesce(v_impv, 0) > 0 then v_impd end, v_cini);   -- implantação zero = sem implantação
  update public.contratos set origem = 'profin' where numero = v_num;   -- criado aqui: fica pendente de envio ao Omie até a planilha ser marcada como enviada
  insert into public.renovacao_perfil (numero_contrato, indice, tipo_pagamento, modelo_renovacao, observacoes)
  values (v_num, v_ind, nullif(trim(coalesce(p ->> 'tipo_pagamento', '')), ''), v_mod, null)
  on conflict (numero_contrato) do update set indice = excluded.indice, tipo_pagamento = excluded.tipo_pagamento, modelo_renovacao = excluded.modelo_renovacao;
  insert into public.fat_contrato_projeto (contrato, projeto_omie, atualizado_por) values (v_num, v_proj, auth.uid()) on conflict (contrato) do update set projeto_omie = excluded.projeto_omie;
  for s in select * from jsonb_array_elements(p -> 'servicos') loop
    perform public._contrato_servico_gravar(v_num, s, v_dpct, v_dini, v_dfim);
    v_n := v_n + 1;
  end loop;
  perform public._contrato_implantacao_sync(v_num);
  return jsonb_build_object('numero', v_num, 'servicos', v_n);
end $$;;

create or replace function public.contratos_omie_marcar(p_numeros text[], p_enviado boolean default true) returns int
language plpgsql security definer set search_path = public as $$
declare v_n int;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para marcar contratos como enviados ao Omie.' using errcode = '42501'; end if;
  if p_numeros is null or coalesce(array_length(p_numeros, 1), 0) = 0 then return 0; end if;
  update public.contratos set omie_planilha_em = case when coalesce(p_enviado, true) then now() end where numero = any (p_numeros);
  get diagnostics v_n = row_count;
  return v_n;
end $$;

create or replace function public.fn_contratos_omie_envio() returns table (numero text, origem text, omie_planilha_em timestamptz, validar_servicos int, validar_cliente boolean)
language sql stable as $$
  select k.numero, k.origem, k.omie_planilha_em,
         (select count(*) from public.contrato_servico_validar v where v.contrato = k.numero)::int,
         (c.validar_motivo is not null)
    from public.contratos k left join public.clientes c on c.cnpj = k.cnpj
$$;

-- itens a validar do contrato: um por serviço (com o código) e, se houver, o do cliente (código nulo)
create or replace function public.fn_contrato_validar(p_numero text) returns table (codigo_produto text, motivo text)
language sql stable as $$
  select v.codigo_produto, v.motivo from public.contrato_servico_validar v where v.contrato = p_numero
  union all
  select null::text, c.validar_motivo from public.contratos k join public.clientes c on c.cnpj = k.cnpj where k.numero = p_numero and c.validar_motivo is not null
  order by 1 nulls first
$$;

-- dá baixa: com o código do serviço limpa o serviço; sem código limpa o aviso do cliente do contrato
create or replace function public.contrato_validar_resolver(p_contrato text, p_codigo_produto text default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para validar o cadastro.' using errcode = '42501'; end if;
  if p_codigo_produto is null then
    update public.clientes set validar_motivo = null where cnpj = (select k.cnpj from public.contratos k where k.numero = p_contrato);
  else
    delete from public.contrato_servico_validar where contrato = p_contrato and codigo_produto = upper(trim(p_codigo_produto));
  end if;
end $$;

-- Como ler a descrição de uma linha do relatório: tipo (implantacao, kit, adicional, fixo_ate, ate, simples), quantidade do “ATÉ N”, isenção e desconto.
-- A cauda é a descrição sem o código do projeto (“010501 - ”) e sem o nome resumido do serviço.
create or replace function public._servico_omie_classificar(p_desc text, p_resumo text, p_codigo text)
returns table (tipo text, qtd numeric, isento boolean, desconto boolean, cauda text)
language sql immutable as $$
  with t as (select trim(both ' -' from replace(regexp_replace(coalesce(p_desc, ''), '^\s*\d+\s*-\s*', ''), coalesce(p_resumo, ''), '')) as c)
  select case when upper(coalesce(p_codigo, '')) = 'SRV00010' then 'implantacao'
              when upper(coalesce(p_codigo, '')) = 'SRV00008' then 'kit'
              when c ~* 'adici' then 'adicional'
              when c ~* 'fixo\s+at[eéÉ]\s*\d' then 'fixo_ate'
              when c ~* 'at[eéÉ]\s*\d+' then 'ate'
              else 'simples' end,
         nullif((regexp_match(c, 'at[eéÉ]\s*(\d+)', 'i'))[1], '')::numeric,
         c ~* 'isen|bonific', c ~* 'descont', c
    from t
$$;

create or replace function public.servicos_omie_importar(p_linhas jsonb, p_aplicar boolean default false) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  g record;
  v_cnpj_ant text := null; v_cnpj_ok boolean := false; v_alvo text := null; v_ctrs text[]; v_cliente text; v_sit text;
  v_linhas int; v_cnpjs int := 0; v_cli_novos int := 0; v_cli_exist int := 0; v_srv_novos int := 0; v_srv_exist int := 0; v_kits int := 0; v_validar int := 0;
  v_com text[] := '{}';
  j_sem jsonb := '[]'; j_varios jsonb := '[]'; j_impl jsonb := '[]'; j_semb jsonb := '[]'; j_inv jsonb := '[]';
  v_base jsonb; v_nb int; v_adic numeric; v_simp numeric; v_total numeric; v_iso boolean; v_desc boolean; v_cauda text; v_motivos text[]; v_modo text; v_qtd numeric; v_impl boolean; v_kit boolean;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para lançar clientes e serviços.' using errcode = '42501'; end if;
  if p_linhas is null or jsonb_typeof(p_linhas) <> 'array' or jsonb_array_length(p_linhas) = 0 then raise exception 'O relatório está vazio.'; end if;
  v_linhas := jsonb_array_length(p_linhas);

  for g in
    with l as (
      select regexp_replace(coalesce(x.cnpj, ''), '\D', '', 'g') as cnpj, nullif(trim(x.cliente), '') as cliente, upper(trim(coalesce(x.codigo, ''))) as codigo,
             nullif(trim(x.resumo), '') as resumo, coalesce(x.valor, 0) as valor, k.tipo, k.qtd, k.isento, k.desconto, k.cauda
        from jsonb_to_recordset(p_linhas) as x(cnpj text, cliente text, descricao text, resumo text, codigo text, valor numeric)
        cross join lateral public._servico_omie_classificar(x.descricao, x.resumo, x.codigo) k)
    select l.cnpj, max(l.cliente) as cliente, l.codigo, max(l.resumo) as resumo,
           jsonb_agg(jsonb_build_object('tipo', l.tipo, 'qtd', l.qtd, 'isento', l.isento, 'desconto', l.desconto, 'cauda', l.cauda, 'valor', l.valor) order by l.valor desc, l.cauda) as ls
      from l group by l.cnpj, l.codigo order by l.cnpj, l.codigo
  loop
    -- novo CNPJ: cliente e contrato
    if g.cnpj is distinct from v_cnpj_ant then
      v_cnpj_ant := g.cnpj; v_cnpjs := v_cnpjs + 1; v_alvo := null; v_cnpj_ok := g.cnpj ~ '^\d{11}(\d{3})?$';
      if not v_cnpj_ok then
        j_inv := j_inv || jsonb_build_object('cnpj', g.cnpj, 'cliente', g.cliente);
      else
        if exists (select 1 from public.clientes c where c.cnpj = g.cnpj) then v_cli_exist := v_cli_exist + 1;
        else
          v_cli_novos := v_cli_novos + 1;
          if p_aplicar then
            insert into public.clientes (cnpj, razao_social, nome_fantasia, validar_motivo)
            values (g.cnpj, coalesce(g.cliente, g.cnpj), g.cliente, 'Cliente lançado pelo relatório do Omie (Contratos por Serviço): o relatório só traz o nome fantasia, usado também como razão social. Conferir os dados.');
          end if;
        end if;
        select array_agg(k.numero order by k.numero) into v_ctrs from public.contratos k where k.cnpj = g.cnpj and k.situacao = 'Ativo';
        if v_ctrs is null then j_sem := j_sem || jsonb_build_object('cnpj', g.cnpj, 'cliente', g.cliente);
        elsif array_length(v_ctrs, 1) > 1 then j_varios := j_varios || jsonb_build_object('cnpj', g.cnpj, 'cliente', g.cliente, 'contratos', to_jsonb(v_ctrs));
        else v_alvo := v_ctrs[1];
        end if;
      end if;
    end if;
    if v_alvo is null then continue; end if;

    -- serviço que o contrato já tem (modelo ou unidades): não mexe
    if exists (select 1 from public.contrato_servicos s where s.contrato = v_alvo and s.codigo_produto = g.codigo)
       or exists (select 1 from public.fat_itens i where i.contrato = v_alvo and i.codigo_produto = g.codigo) then
      v_srv_exist := v_srv_exist + 1; continue;
    end if;

    select coalesce(sum((x ->> 'valor')::numeric), 0), coalesce(bool_or((x ->> 'isento')::boolean), false), coalesce(bool_or((x ->> 'desconto')::boolean), false),
           coalesce(sum((x ->> 'valor')::numeric) filter (where x ->> 'tipo' = 'adicional'), 0), coalesce(sum((x ->> 'valor')::numeric) filter (where x ->> 'tipo' = 'simples'), 0),
           count(*) filter (where x ->> 'tipo' in ('fixo_ate', 'ate')),
           (select b.value from jsonb_array_elements(g.ls) b where b.value ->> 'tipo' in ('fixo_ate', 'ate') limit 1),
           string_agg(x ->> 'cauda', ' | ') filter (where coalesce(x ->> 'cauda', '') <> ''),
           bool_or(x ->> 'tipo' = 'implantacao'), bool_or(x ->> 'tipo' = 'kit')
      into v_total, v_iso, v_desc, v_adic, v_simp, v_nb, v_base, v_cauda, v_impl, v_kit
      from jsonb_array_elements(g.ls) x;
    v_motivos := '{}';
    if v_iso then v_motivos := v_motivos || ('Isenção na descrição do Omie (“' || coalesce(v_cauda, '') || '”): conferir a concessão; o valor lançado é o do relatório'); end if;
    if v_desc then v_motivos := v_motivos || ('Desconto na descrição do Omie (“' || coalesce(v_cauda, '') || '”): conferir se o valor já está com o desconto'); end if;

    if v_impl then
      j_impl := j_impl || jsonb_build_object('cnpj', g.cnpj, 'contrato', v_alvo, 'valor', v_total); continue;
    elsif v_kit then
      if v_total <= 0 then j_semb := j_semb || jsonb_build_object('cnpj', g.cnpj, 'contrato', v_alvo, 'codigo', g.codigo, 'motivo', 'Kit sem valor no relatório'); continue; end if;
      v_motivos := ('Quantidade de kits não informada: o Omie traz só o total de R$ ' || public.fat_brl(v_total) || ' (lançado como 1 kit)') || v_motivos;
      if p_aplicar then
        perform public.fat_kits_contrato_definir(v_alvo, g.codigo, g.resumo, jsonb_build_array(jsonb_build_object('valor', v_total, 'qtd', 1, 'isento', v_iso, 'observacao', 'Lançado pelo relatório do Omie: confirmar a quantidade de kits')));
      end if;
      v_kits := v_kits + 1;
    elsif v_nb > 0 then
      v_qtd := (v_base ->> 'qtd')::numeric;
      if v_adic > 0 then v_motivos := v_motivos || ('Valor da placa adicional não informado: o Omie traz só o total de R$ ' || public.fat_brl(v_adic) || '; informe o valor por placa (faixa 2)'); end if;
      if v_base ->> 'tipo' = 'ate' then v_motivos := v_motivos || ('Confirmar se “ATÉ ' || v_qtd::int || ' PLACAS” é valor fixo (piso) ou por placa: lançado como valor fixo até ' || v_qtd::int || ' placas'); end if;
      if v_nb > 1 then v_motivos := v_motivos || array['Mais de uma faixa base no Omie: lançada a de maior valor']; end if;
      if p_aplicar then
        insert into public.contrato_servicos (contrato, codigo_produto, produto, modo, fx1_qtd, fx1_valor, faixa_modo, faixa1_por_placa, observacao, criado_por)
        values (v_alvo, g.codigo, g.resumo, 'PLACA-FAIXA', v_qtd, (v_base ->> 'valor')::numeric, case when v_adic > 0 then 'ADICIONAL' else 'SUBSTITUI' end, false,
                'Lançado pelo relatório do Omie (Contratos por Serviço)', auth.uid());
      end if;
    elsif v_simp > 0 or (v_simp = 0 and v_adic = 0) then
      v_modo := case when v_simp > 0 then 'VALOR FIXO' else 'SEM COBRANÇA' end;
      if v_simp > 0 then v_motivos := v_motivos || ('Modo de cobrança não identificado na descrição: lançado como valor fixo de R$ ' || public.fat_brl(v_simp) || '; confirmar (valor fixo, por placa ou faixa)');
      else v_motivos := v_motivos || array['Valor zero no relatório: lançado sem cobrança; confirmar']; end if;
      if v_adic > 0 then v_motivos := v_motivos || ('Também há placa adicional de R$ ' || public.fat_brl(v_adic) || ' no relatório, não lançada'); end if;
      if p_aplicar then
        insert into public.contrato_servicos (contrato, codigo_produto, produto, modo, valor_fixo, observacao, criado_por)
        values (v_alvo, g.codigo, g.resumo, v_modo, case when v_simp > 0 then v_simp end, 'Lançado pelo relatório do Omie (Contratos por Serviço)', auth.uid());
      end if;
    else
      j_semb := j_semb || jsonb_build_object('cnpj', g.cnpj, 'contrato', v_alvo, 'codigo', g.codigo, 'motivo', 'Só há placa adicional (R$ ' || public.fat_brl(v_adic) || ') e nenhuma faixa base'); continue;
    end if;

    v_srv_novos := v_srv_novos + 1; v_com := v_com || v_alvo;
    if coalesce(array_length(v_motivos, 1), 0) > 0 then
      v_validar := v_validar + 1;
      if p_aplicar then
        insert into public.contrato_servico_validar (contrato, codigo_produto, motivo, criado_por) values (v_alvo, g.codigo, array_to_string(v_motivos, '; '), auth.uid())
        on conflict (contrato, codigo_produto) do update set motivo = excluded.motivo, criado_em = now(), criado_por = excluded.criado_por;
      end if;
    end if;
  end loop;

  return jsonb_build_object('aplicado', coalesce(p_aplicar, false), 'linhas', v_linhas, 'cnpjs', v_cnpjs, 'clientes_novos', v_cli_novos, 'clientes_existentes', v_cli_exist,
    'contratos_com_servicos', (select count(distinct x) from unnest(v_com) x), 'servicos_novos', v_srv_novos, 'servicos_ja_cadastrados', v_srv_exist, 'kits', v_kits, 'a_validar', v_validar,
    'sem_contrato_ativo', j_sem, 'varios_contratos', j_varios, 'implantacoes', j_impl, 'sem_base', j_semb, 'cnpj_invalido', j_inv);
end $$;

notify pgrst, 'reload schema';

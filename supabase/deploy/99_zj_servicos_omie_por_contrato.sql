-- ProFin — atualização 0137 (Lançar os serviços do relatório Contratos por Serviço do Omie nos contratos, por número do contrato). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0137 — Lançar os serviços do relatório “Contratos por Serviço” do Omie (versão com número do contrato, quantidade e valor unitário) nos contratos.
--   • servicos_omie_contrato_importar(linhas, aplicar, mapa): liga cada linha ao contrato PELO NÚMERO, valida e lança os serviços que o contrato ainda não tem (nos contratos sem nenhum serviço
--     e também os que faltam nos demais; serviço que o contrato já tem não muda). Com aplicar = falso só simula.
-- Como ler a descrição e a quantidade de cada linha:
--   “… ATÉ N PLACAS” / “… FIXO ATÉ N PLACAS”  → PLACA-FAIXA: 1ª faixa = valor fixo (piso) até N placas, já VALIDADA (quantidade 1 × valor); quantidade maior que 1 = valor por placa até N;
--   “… PLACA ADICIONAL”                       → 2ª faixa: o valor unitário da linha é o valor por placa adicional (faixa ADICIONAL, cobra o piso + as placas além de N). É o indício da 2ª faixa;
--   sem linha de placa adicional (sem indício) → lança a 1ª faixa e deixa PENDENTE SÓ a 2ª faixa (valor por placa adicional), em “validar”;
--   sem “ATÉ N”: quantidade 1 = VALOR FIXO; quantidade maior que 1 ou fração (indicações de multa) = PLACA-FIXO com o valor unitário;
--   O código da coluna “Código do Serviço Cadastrado” (SRV) vale quando vem; se for diferente do serviço da descrição, vira conflito. Sem código, vale o nome (catálogo; “ISENTO/DESCONTO/filial” no fim do nome é ignorado para achar o serviço, e isenção/desconto vão para “validar”);
--   Comodato de sonda (SRV00008) = linhas de kit (quantidade × valor; “BONIFICADO” = isento); Implantação não é serviço do contrato (só listada).
-- Validações devolvidas: contrato inexistente ou cancelado no ProFin, nome do cliente diferente, soma do relatório × valor mensal do contrato, serviço sem código (com mapa para informar o SRV),
-- conflitos (mais de uma linha base, só placa adicional, base sem “ATÉ N” com placa adicional).
-- Pode ser rodado de novo sem erro.

-- nome do serviço sem acento, sem o código do projeto (“010501 - ”), sem “Prometa” nem “Módulo” no início e só letras e números: compara o nome do relatório com o do cadastro
create or replace function public._srv_nome_norm(p text) returns text
language sql immutable as $$
  select regexp_replace(
           regexp_replace(
             regexp_replace(translate(lower(coalesce(p, '')), 'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc'), '^\s*\d+\s*-\s*', ''),
             '^\s*(prometa\s*[:\-]?\s*)?(modulo\M\s*)?', ''),
           '[^a-z0-9]', '', 'g')
$$;

-- tipo da linha (adicional, fixo_ate, ate, bonif, simples), o N do “ATÉ N”, o nome-base do serviço (sem “ATÉ N”, “PLACA ADICIONAL”, “ISENTO/ISENÇÃO”, “DESCONTO…” nem “BONIFICADO…”) e os sinais de isenção e de desconto
drop function if exists public._srv_pivot_classificar(text);
create or replace function public._srv_pivot_classificar(p_desc text)
returns table (base text, tipo text, n numeric, isento boolean, desconto boolean)
language sql immutable as $$
  with t as (select trim(regexp_replace(coalesce(p_desc, ''), '^\s*\d+\s*-\s*', '')) as c)
  select trim(both ' -' from regexp_replace(regexp_replace(regexp_replace(t.c, '\s*-?\s*(fixo\s+)?\mat[eéÉ]\s*\d+\s*placas?', '', 'ig'), '\s*-?\s*placa\s+adic\w*', '', 'ig'), '\s*-?\s*\m(isen\w*|bonific\w*|descont\w*).*$', '', 'ig')),
         case when t.c ~* 'adic' then 'adicional'
              when t.c ~* 'fixo\s+\mat[eéÉ]\s*\d' then 'fixo_ate'
              when t.c ~* '\mat[eéÉ]\s*\d+' then 'ate'
              when t.c ~* 'bonific' then 'bonif'
              else 'simples' end,
         nullif((regexp_match(t.c, '\mat[eéÉ]\s*(\d+)', 'i'))[1], '')::numeric,
         t.c ~* 'isen|bonific', t.c ~* 'descont'
    from t
$$;

create or replace function public.servicos_omie_contrato_importar(p_linhas jsonb, p_aplicar boolean default false, p_mapa jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  g record; ctr record;
  v_ctr_ant text := null; v_ok boolean := false; v_linhas int; v_contratos int := 0; v_achados int := 0; v_sem_srv int := 0; v_com text[] := '{}'; v_comp text[] := '{}';
  v_novos int := 0; v_exist int := 0; v_kits int := 0; v_validar int := 0; v_faixa_ok int := 0; v_faixa_pend int := 0;
  j_sem jsonb := '[]'; j_cancel jsonb := '[]'; j_nome jsonb := '[]'; j_valor jsonb := '[]'; j_desc jsonb := '[]'; j_conf jsonb := '[]'; j_impl jsonb := '[]'; j_novos jsonb := '[]';
  v_nb int; v_na int; v_nz int; b jsonb; a jsonb; v_cod text; v_prod text; v_motivos text[]; v_modo text; v_n numeric; v_unit numeric; v_total numeric; v_por_placa boolean; v_soma numeric;
  v_kit jsonb; v_det text; v_tinha boolean; v_cli text; v_seen text[] := '{}';
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para lançar serviços nos contratos.' using errcode = '42501'; end if;
  if p_linhas is null or jsonb_typeof(p_linhas) <> 'array' or jsonb_array_length(p_linhas) = 0 then raise exception 'O relatório está vazio.'; end if;
  v_linhas := jsonb_array_length(p_linhas);

  for g in
    with cat as (
      select q.n as norm, min(q.codigo_produto) as codigo, count(distinct q.codigo_produto) as qtd, min(q.produto) as produto
        from (select public._srv_nome_norm(c.produto) as n, c.codigo_produto, c.produto from public.fn_catalogo_servicos() c) q where q.n <> '' group by q.n),
    l0 as (
      select trim(x.contrato) as contrato, nullif(trim(x.cliente), '') as cliente, x.descricao, coalesce(x.qtd, 0) as qtd, coalesce(x.unitario, 0) as unitario, coalesce(x.total, 0) as total, k.base, k.tipo, k.n, k.isento, k.desconto,
               case when upper(trim(coalesce(x.codigo, ''))) ~ '^SRV\d+$' then upper(trim(x.codigo)) end as cod_rel
        from jsonb_to_recordset(p_linhas) as x(contrato text, cliente text, descricao text, qtd numeric, unitario numeric, total numeric, codigo text)
        cross join lateral public._srv_pivot_classificar(x.descricao) k
       where nullif(trim(x.contrato), '') is not null and nullif(trim(x.descricao), '') is not null),
    l as (select l0.*, public._srv_nome_norm(l0.base) as norm from l0)
    select l.contrato, l.norm, max(l.base) as base, max(l.cliente) as cliente,
           coalesce(nullif(p_mapa ->> l.norm, ''), max(l.cod_rel), case when l.norm like 'comodatosonda%' then 'SRV00008' end,
                    (select c.codigo from cat c where c.norm = l.norm and c.qtd = 1),
                    (select c.codigo from cat c where c.qtd = 1 and l.norm like c.norm || '%' order by length(c.norm) desc limit 1)) as codigo,
           max(l.cod_rel) as cod_rel,
           coalesce((select c.codigo from cat c where c.norm = l.norm and c.qtd = 1), case when l.norm like 'comodatosonda%' then 'SRV00008' end) as cod_desc,
           (select c.produto from cat c where c.norm = l.norm and c.qtd = 1) as produto_cad,
           jsonb_agg(jsonb_build_object('tipo', l.tipo, 'n', l.n, 'qtd', l.qtd, 'unit', l.unitario, 'total', l.total, 'desc', l.descricao, 'isento', l.isento, 'desconto', l.desconto) order by l.total desc, l.descricao) as ls
      from l group by l.contrato, l.norm order by l.contrato, l.norm
  loop
    -- contrato novo: existência, situação, nome do cliente e soma
    if g.contrato is distinct from v_ctr_ant then
      v_ctr_ant := g.contrato; v_contratos := v_contratos + 1; v_ok := false;
      select max(nullif(trim(x ->> 'cliente'), '')) into v_cli from jsonb_array_elements(p_linhas) x where trim(x ->> 'contrato') = g.contrato;
      select k.numero, k.situacao, k.valor_mensal, coalesce(cl.nome_fantasia, cl.razao_social) as nome into ctr
        from public.contratos k left join public.clientes cl on cl.cnpj = k.cnpj where k.numero = g.contrato;
      if not found then
        j_sem := j_sem || jsonb_build_object('contrato', g.contrato, 'cliente', v_cli,
          'valor', (select coalesce(sum((x ->> 'total')::numeric), 0) from jsonb_array_elements(p_linhas) x where trim(x ->> 'contrato') = g.contrato));
      else
        v_achados := v_achados + 1;
        if ctr.situacao = 'Cancelado' then j_cancel := j_cancel || jsonb_build_object('contrato', g.contrato, 'cliente', v_cli, 'sistema', ctr.nome);
        else
          v_ok := true;
          if v_cli is not null and ctr.nome is not null
             and public._srv_nome_norm(v_cli) not like '%' || left(public._srv_nome_norm(ctr.nome), 8) || '%' and public._srv_nome_norm(ctr.nome) not like '%' || left(public._srv_nome_norm(v_cli), 8) || '%' then
            j_nome := j_nome || jsonb_build_object('contrato', g.contrato, 'relatorio', v_cli, 'sistema', ctr.nome);
          end if;
          select coalesce(sum((x ->> 'total')::numeric), 0) into v_soma from jsonb_array_elements(p_linhas) x where trim(x ->> 'contrato') = g.contrato and coalesce(x ->> 'descricao', '') !~* 'implanta';
          if abs(v_soma - coalesce(ctr.valor_mensal, 0)) >= 1 then
            j_valor := j_valor || jsonb_build_object('contrato', g.contrato, 'cliente', v_cli, 'relatorio', v_soma, 'sistema', ctr.valor_mensal);
          end if;
          v_tinha := exists (select 1 from public.contrato_servicos s where s.contrato = g.contrato) or exists (select 1 from public.fat_itens i where i.contrato = g.contrato);
          if not v_tinha then v_sem_srv := v_sem_srv + 1; end if;
        end if;
      end if;
    end if;
    if not v_ok then continue; end if;

    -- implantação: cobrança única, não é serviço do contrato
    if g.norm = 'implantacao' then
      j_impl := j_impl || jsonb_build_object('contrato', g.contrato, 'valor', (select coalesce(sum((x ->> 'total')::numeric), 0) from jsonb_array_elements(g.ls) x)); continue;
    end if;
    -- serviço sem código: vai para a lista de nomes a informar
    if g.codigo is null then
      j_desc := j_desc || jsonb_build_object('nome', g.base, 'norm', g.norm, 'contrato', g.contrato); continue;
    end if;
    v_cod := upper(trim(g.codigo));
    -- o código do relatório precisa bater com o serviço da descrição (ex.: “Comodato sonda” cadastrado com o código de Pneus)
    if g.cod_rel is not null and g.cod_desc is not null and g.cod_rel <> g.cod_desc and nullif(p_mapa ->> g.norm, '') is null then
      j_conf := j_conf || jsonb_build_object('contrato', g.contrato, 'codigo', g.cod_rel, 'servico', g.base, 'motivo', 'O código do serviço no relatório (' || g.cod_rel || ') é diferente do serviço da descrição (' || g.cod_desc || '): ' || g.base || '. Corrija o cadastro do serviço no Omie'); continue;
    end if;
    v_prod := coalesce(g.produto_cad, (select c.produto from public.fn_catalogo_servicos() c where c.codigo_produto = v_cod limit 1), g.base);
    -- o mesmo código em duas linhas do relatório para o contrato (ex.: serviço por filial): o cadastro tem um serviço por código; fica para decidir
    if (g.contrato || '|' || v_cod) = any (v_seen) then
      j_conf := j_conf || jsonb_build_object('contrato', g.contrato, 'codigo', v_cod, 'servico', g.base, 'motivo', 'O mesmo serviço aparece em mais de uma linha do relatório (' || g.base || '): o contrato guarda um serviço por código; lance o outro à mão'); continue;
    end if;
    -- serviço que o contrato já tem: não mexe
    if exists (select 1 from public.contrato_servicos s where s.contrato = g.contrato and s.codigo_produto = v_cod) or exists (select 1 from public.fat_itens i where i.contrato = g.contrato and i.codigo_produto = v_cod) then
      v_exist := v_exist + 1; continue;
    end if;

    select count(*) filter (where x ->> 'tipo' in ('simples', 'ate', 'fixo_ate')), count(*) filter (where x ->> 'tipo' = 'adicional'), count(*) filter (where x ->> 'tipo' = 'bonif')
      into v_nb, v_na, v_nz from jsonb_array_elements(g.ls) x;
    select x.value into b from jsonb_array_elements(g.ls) x where x.value ->> 'tipo' in ('simples', 'ate', 'fixo_ate') order by (x.value ->> 'total')::numeric desc limit 1;
    select x.value into a from jsonb_array_elements(g.ls) x where x.value ->> 'tipo' = 'adicional' order by (x.value ->> 'total')::numeric desc limit 1;
    v_motivos := '{}'; v_det := null;
    if exists (select 1 from jsonb_array_elements(g.ls) x where (x.value ->> 'isento')::boolean) then
      v_motivos := v_motivos || ('Isenção na descrição do Omie (“' || (select min(x.value ->> 'desc') from jsonb_array_elements(g.ls) x where (x.value ->> 'isento')::boolean) || '”): conferir a concessão; o valor lançado é o do relatório');
    end if;
    if exists (select 1 from jsonb_array_elements(g.ls) x where (x.value ->> 'desconto')::boolean) then
      v_motivos := v_motivos || ('Desconto na descrição do Omie (“' || (select min(x.value ->> 'desc') from jsonb_array_elements(g.ls) x where (x.value ->> 'desconto')::boolean) || '”): conferir se o valor já está com o desconto');
    end if;

    -- kits de aferição (comodato de sonda): quantidade × valor; bonificado = isento
    if v_cod = 'SRV00008' then
      select coalesce(jsonb_agg(jsonb_build_object('valor', case when x.value ->> 'tipo' = 'bonif' then coalesce((select max((y.value ->> 'unit')::numeric) from jsonb_array_elements(g.ls) y where y.value ->> 'tipo' = 'simples'), (x.value ->> 'unit')::numeric) else (x.value ->> 'unit')::numeric end,
                                                  'qtd', (x.value ->> 'qtd')::numeric, 'isento', x.value ->> 'tipo' = 'bonif', 'observacao', 'Lançado pelo relatório do Omie (Contratos por Serviço)')), '[]'::jsonb)
        into v_kit from jsonb_array_elements(g.ls) x where (x.value ->> 'qtd')::numeric > 0 and ((x.value ->> 'unit')::numeric > 0 or x.value ->> 'tipo' = 'bonif');
      if jsonb_array_length(v_kit) = 0 then j_conf := j_conf || jsonb_build_object('contrato', g.contrato, 'codigo', v_cod, 'servico', v_prod, 'motivo', 'Kit sem quantidade ou valor no relatório'); continue; end if;
      if p_aplicar then perform public.fat_kits_contrato_definir(g.contrato, v_cod, v_prod, v_kit); end if;
      v_kits := v_kits + 1; v_modo := 'POR KIT';
      v_det := (select string_agg((k.value ->> 'qtd') || ' × R$ ' || public.fat_brl((k.value ->> 'valor')::numeric) || case when (k.value ->> 'isento')::boolean then ' (isento)' else '' end, ' + ') from jsonb_array_elements(v_kit) k);
    elsif v_nb = 0 then
      j_conf := j_conf || jsonb_build_object('contrato', g.contrato, 'codigo', v_cod, 'servico', v_prod, 'motivo', case when v_na > 0 then 'Só há placa adicional no relatório, sem a faixa base' else 'Só há linha bonificada, sem valor' end); continue;
    elsif v_nb > 1 or v_na > 1 then
      j_conf := j_conf || jsonb_build_object('contrato', g.contrato, 'codigo', v_cod, 'servico', v_prod, 'motivo', 'Mais de uma linha base ou de placa adicional para o mesmo serviço (' || (select string_agg(x ->> 'desc', ' | ') from jsonb_array_elements(g.ls) x) || ')'); continue;
    else
      v_unit := (b ->> 'unit')::numeric; v_total := (b ->> 'total')::numeric; v_n := nullif(b ->> 'n', '')::numeric;
      if b ->> 'tipo' in ('ate', 'fixo_ate') then
        -- 1ª faixa: valor fixo até N placas (quantidade 1) ou valor por placa até N (quantidade maior)
        v_por_placa := (b ->> 'qtd')::numeric > 1;
        v_modo := 'PLACA-FAIXA';
        if a is not null and (a ->> 'unit')::numeric > 0 then
          v_faixa_ok := v_faixa_ok + 1;   -- há indício da 2ª faixa: o valor por placa adicional vem do relatório
          v_det := 'até ' || v_n::int || ' placas: R$ ' || public.fat_brl(case when v_por_placa then v_unit else v_total end) || case when v_por_placa then ' por placa' else ' (fixo)' end || '; adicional R$ ' || public.fat_brl((a ->> 'unit')::numeric) || ' por placa';
        else
          v_faixa_pend := v_faixa_pend + 1;   -- sem indício: só a 2ª faixa fica pendente
          v_motivos := v_motivos || array['2ª faixa pendente: o relatório não traz placa adicional para este serviço. Informe o valor por placa adicional (faixa 2), se houver'];
          v_det := 'até ' || v_n::int || ' placas: R$ ' || public.fat_brl(case when v_por_placa then v_unit else v_total end) || case when v_por_placa then ' por placa' else ' (fixo)' end || '; 2ª faixa pendente';
        end if;
        if p_aplicar then
          insert into public.contrato_servicos (contrato, codigo_produto, produto, modo, fx1_qtd, fx1_valor, fx2_valor, faixa_modo, faixa1_por_placa, observacao, criado_por)
          values (g.contrato, v_cod, v_prod, 'PLACA-FAIXA', v_n, case when v_por_placa then v_unit else v_total end, case when a is not null and (a ->> 'unit')::numeric > 0 then (a ->> 'unit')::numeric end, 'ADICIONAL', v_por_placa,
                  'Lançado pelo relatório do Omie (Contratos por Serviço)' || case when a is not null then format('; placa adicional no Omie: %s placa(s) a R$ %s', a ->> 'qtd', public.fat_brl((a ->> 'unit')::numeric)) else '' end, auth.uid());
        end if;
      else
        -- sem “ATÉ N”: quantidade 1 = valor fixo; quantidade maior ou fração (indicações) = valor por placa/indicação
        if v_na > 0 and not (abs(coalesce((a ->> 'unit')::numeric, 0) - v_unit) < 0.005 and (b ->> 'qtd')::numeric > 1) then
          j_conf := j_conf || jsonb_build_object('contrato', g.contrato, 'codigo', v_cod, 'servico', v_prod, 'motivo', 'Há placa adicional, mas a linha base não diz até quantas placas vale (“ATÉ N PLACAS”): ' || (b ->> 'desc') || ' | ' || (a ->> 'desc')); continue;
        end if;
        if v_unit <= 0 and v_total <= 0 then v_modo := 'SEM COBRANÇA'; v_motivos := v_motivos || array['Valor zero no relatório: lançado sem cobrança; confirmar'];
        elsif (b ->> 'qtd')::numeric = 1 then v_modo := 'VALOR FIXO';
        else v_modo := 'PLACA-FIXO'; end if;
        v_det := case v_modo when 'VALOR FIXO' then 'valor fixo R$ ' || public.fat_brl(v_total) when 'PLACA-FIXO' then 'R$ ' || public.fat_brl(v_unit) || ' por ' || case when (b ->> 'qtd')::numeric < 1 then 'indicação' else 'placa' end else 'sem cobrança' end;
        if p_aplicar then
          insert into public.contrato_servicos (contrato, codigo_produto, produto, modo, valor_fixo, placa_fixo, observacao, criado_por)
          values (g.contrato, v_cod, v_prod, v_modo, case when v_modo = 'VALOR FIXO' then v_total end, case when v_modo = 'PLACA-FIXO' then v_unit end, 'Lançado pelo relatório do Omie (Contratos por Serviço)', auth.uid());
        end if;
      end if;
    end if;

    v_seen := v_seen || (g.contrato || '|' || v_cod);
    v_novos := v_novos + 1; v_com := v_com || g.contrato; if v_tinha then v_comp := v_comp || g.contrato; end if;
    if coalesce(array_length(v_motivos, 1), 0) > 0 then
      v_validar := v_validar + 1;
      if p_aplicar then
        insert into public.contrato_servico_validar (contrato, codigo_produto, motivo, criado_por) values (g.contrato, v_cod, array_to_string(v_motivos, '; '), auth.uid())
        on conflict (contrato, codigo_produto) do update set motivo = excluded.motivo, criado_em = now(), criado_por = excluded.criado_por;
      end if;
    end if;
    j_novos := j_novos || jsonb_build_object('contrato', g.contrato, 'codigo', v_cod, 'servico', v_prod, 'modo', v_modo, 'detalhe', v_det, 'validar', array_to_string(v_motivos, '; '));
  end loop;

  return jsonb_build_object('aplicado', coalesce(p_aplicar, false), 'linhas', v_linhas, 'contratos', v_contratos, 'contratos_encontrados', v_achados, 'contratos_sem_servico', v_sem_srv, 'contratos_completados', (select count(distinct x) from unnest(v_comp) x),
    'contratos_com_servicos_lancados', (select count(distinct x) from unnest(v_com) x), 'servicos_novos', v_novos, 'servicos_ja_cadastrados', v_exist, 'kits', v_kits, 'a_validar', v_validar,
    'faixas_com_indicio', v_faixa_ok, 'faixas_2a_pendente', v_faixa_pend,
    'sem_contrato', j_sem, 'contrato_cancelado', j_cancel, 'cliente_divergente', j_nome, 'valor_divergente', j_valor, 'servico_sem_codigo', j_desc, 'conflitos', j_conf, 'implantacoes', j_impl, 'novos', j_novos);
end $$;

grant execute on function public._srv_nome_norm(text), public._srv_pivot_classificar(text), public.servicos_omie_contrato_importar(jsonb, boolean, jsonb) to authenticated;

notify pgrst, 'reload schema';
select public.registrar_versao(137, 'servicos_omie_por_contrato');

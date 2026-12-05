-- ProFin — atualização 0082 (contratos: histórico do status importação × manual e exclusão com dupla validação). Para bancos que JÁ rodaram 0081. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0082 — Contratos: histórico do status (importação × manual) e exclusão com dupla validação.
--   • O status do contrato continua vindo da importação do Omie (Contratos e Serviços). Toda troca fica registrada em contrato_situacao_historico com a origem
--     (importacao | manual); a troca manual é feita em contrato_atualizar. A ficha mostra o histórico.
--   • O valor do contrato deixa de ser dado de cadastro: depende dos serviços e das cobranças (o valor do Omie segue só como referência importada).
--   • contrato_excluir(numero, confirmacao) exclui o contrato só para administrador e só se a confirmação digitada for igual ao número (segunda validação, além da
--     confirmação da tela). Não exclui contrato com título emitido, faturamento calculado, concessão ou contrato anual (nesses casos mude o status para Cancelado).
--     Antes de apagar guarda um retrato completo em contratos_excluidos (contrato, renovação, serviços, itens e unidades) e apaga o que é do contrato.
--   • fn_contrato_exclusao_bloqueios(numero) mostra o que bloqueia e o que seria apagado.
-- Pode ser rodado de novo sem erro.

create table if not exists public.contrato_situacao_historico (
  id       bigint generated always as identity primary key,
  contrato text not null,
  de       text,
  para     text not null,
  origem   text not null check (origem in ('importacao', 'manual')),
  em       timestamptz not null default now(),
  por      uuid,
  por_nome text
);
create index if not exists contrato_situacao_historico_idx on public.contrato_situacao_historico (contrato, em desc);
alter table public.contrato_situacao_historico enable row level security;
drop policy if exists contrato_situacao_historico_select on public.contrato_situacao_historico;
create policy contrato_situacao_historico_select on public.contrato_situacao_historico for select to authenticated using ((select public.is_member()));

create or replace function public.contratos_situacao_trg() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_nome text;
begin
  if old.situacao is not distinct from new.situacao then return null; end if;
  select coalesce(p.nome, p.email) into v_nome from public.profiles p where p.id = auth.uid();
  insert into public.contrato_situacao_historico (contrato, de, para, origem, por, por_nome)
  values (new.numero, old.situacao, new.situacao, case when coalesce(current_setting('profin.situacao_origem', true), '') = 'manual' then 'manual' else 'importacao' end, auth.uid(), v_nome);
  return null;
end $$;
drop trigger if exists trg_contratos_situacao on public.contratos;
create trigger trg_contratos_situacao after update of situacao on public.contratos for each row execute function public.contratos_situacao_trg();

create or replace function public.contrato_atualizar(p_numero text, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_proj text := nullif(trim(coalesce(p ->> 'projeto_omie', '')), ''); v_sit text := nullif(trim(coalesce(p ->> 'situacao', '')), '');
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para alterar contratos.' using errcode = '42501'; end if;
  if not exists (select 1 from public.contratos where numero = p_numero) then raise exception 'O contrato % não existe.', p_numero; end if;
  perform set_config('profin.situacao_origem', 'manual', true);   -- a troca de status feita aqui entra no histórico como manual (a importação do Omie entra como importação)
  if v_sit is not null and v_sit not in ('Ativo', 'Suspenso', 'Cancelado') then raise exception 'Status inválido: use Ativo, Suspenso ou Cancelado.'; end if;
  if p ? 'indice' and nullif(trim(coalesce(p ->> 'indice', '')), '') is not null and (p ->> 'indice') not in ('IGP-M', 'IPCA', 'INPC', 'IPC', 'Sem índice') then raise exception 'Índice inválido.'; end if;
  if p ? 'modelo_renovacao' and nullif(trim(coalesce(p ->> 'modelo_renovacao', '')), '') is not null and (p ->> 'modelo_renovacao') not in ('Automática', 'Aditivo') then raise exception 'Tipo de renovação inválido.'; end if;
  update public.contratos c set
    situacao = coalesce(v_sit, c.situacao),
    vigencia_inicial = case when p ? 'vigencia_inicial' then nullif(p ->> 'vigencia_inicial', '')::date else c.vigencia_inicial end,
    vigencia_final = case when p ? 'vigencia_final' then nullif(p ->> 'vigencia_final', '')::date else c.vigencia_final end,
    valor_mensal = case when p ? 'valor_mensal' then coalesce(nullif(p ->> 'valor_mensal', '')::numeric, 0) else c.valor_mensal end,
    dia_faturamento = case when p ? 'dia_faturamento' then nullif(p ->> 'dia_faturamento', '')::int else c.dia_faturamento end,
    vendedor = case when p ? 'vendedor' then nullif(trim(coalesce(p ->> 'vendedor', '')), '') else c.vendedor end,
    observacoes = case when p ? 'observacoes' then nullif(trim(coalesce(p ->> 'observacoes', '')), '') else c.observacoes end,
    fidelidade_meses = case when p ? 'fidelidade_meses' then nullif(p ->> 'fidelidade_meses', '')::int else c.fidelidade_meses end,
    fidelidade_inicio = case when p ? 'fidelidade_inicio' then nullif(p ->> 'fidelidade_inicio', '')::date else c.fidelidade_inicio end,
    implantacao_valor = case when p ? 'implantacao_valor' then nullif(p ->> 'implantacao_valor', '')::numeric else c.implantacao_valor end,
    implantacao_faturar_em = case when p ? 'implantacao_faturar_em' then nullif(p ->> 'implantacao_faturar_em', '')::date else c.implantacao_faturar_em end,
    cobranca_inicio = case when p ? 'cobranca_inicio' then nullif(p ->> 'cobranca_inicio', '')::date else c.cobranca_inicio end
   where c.numero = p_numero;
  if exists (select 1 from public.contratos c where c.numero = p_numero and coalesce(c.implantacao_valor, 0) > 0 and c.implantacao_faturar_em is null) then raise exception 'Informe a data em que a implantação será faturada.'; end if;
  if p ? 'indice' or p ? 'modelo_renovacao' or p ? 'tipo_pagamento' then
    insert into public.renovacao_perfil (numero_contrato, indice, tipo_pagamento, modelo_renovacao)
    values (p_numero, nullif(trim(coalesce(p ->> 'indice', '')), ''), nullif(trim(coalesce(p ->> 'tipo_pagamento', '')), ''), nullif(trim(coalesce(p ->> 'modelo_renovacao', '')), ''))
    on conflict (numero_contrato) do update set
      indice = case when p ? 'indice' then excluded.indice else public.renovacao_perfil.indice end,
      tipo_pagamento = case when p ? 'tipo_pagamento' then excluded.tipo_pagamento else public.renovacao_perfil.tipo_pagamento end,
      modelo_renovacao = case when p ? 'modelo_renovacao' then excluded.modelo_renovacao else public.renovacao_perfil.modelo_renovacao end;
  end if;
  if p ? 'implantacao_valor' or p ? 'implantacao_faturar_em' then perform public._contrato_implantacao_sync(p_numero); end if;
  if v_proj is not null then
    if not public.fat_projeto_valido(v_proj) then raise exception 'Projeto no Omie inválido.'; end if;
    if exists (select 1 from public.fat_itens where contrato = p_numero) then perform public.fat_contrato_projeto_definir(p_numero, v_proj);
    else insert into public.fat_contrato_projeto (contrato, projeto_omie, atualizado_por) values (p_numero, v_proj, auth.uid()) on conflict (contrato) do update set projeto_omie = excluded.projeto_omie; end if;
  end if;
  return jsonb_build_object('numero', p_numero);
end $$;

create or replace function public.fn_contrato_ficha(p_numero text) returns jsonb
language plpgsql stable as $$
declare
  k public.contratos; cl public.clientes; v_comp date; v_proj text; v_res jsonb; v_serv jsonb; v_und jsonb; v_emp jsonb; v_diag jsonb := '[]'::jsonb; v_calc numeric; v_nsrv int; v_nund int; v_perfil public.renovacao_perfil;
begin
  select * into k from public.contratos where numero = p_numero;
  if not found then return null; end if;
  select * into cl from public.clientes where cnpj = k.cnpj;
  select max(competencia) into v_comp from public.fat_linhas;
  select projeto_omie into v_proj from public.fat_contrato_projeto where contrato = p_numero;
  select * into v_perfil from public.renovacao_perfil where numero_contrato = p_numero;

  -- serviços: do cadastro (itens por unidade e kits do contrato) e o modelo ainda sem unidade
  select coalesce(jsonb_agg(s order by s ->> 'codigo_produto'), '[]'::jsonb) into v_serv from (
    select jsonb_build_object('codigo_produto', g.codigo_produto, 'produto', g.produto, 'modo', g.modo, 'origem', 'cadastro', 'itens', g.itens, 'unidades', g.unidades,
             'valor_calculado', (select round(sum(l.valor_calc) filter (where l.cobra), 2) from public.fat_linhas l where l.competencia = v_comp and l.contrato = p_numero and l.codigo_produto is not distinct from g.codigo_produto),
             'preco', g.preco, 'kits', g.kits) as s
      from (select i.codigo_produto, max(i.produto) as produto, (array_agg(i.modo order by i.id))[1] as modo, count(*)::int as itens, count(distinct i.cod_unidade)::int as unidades,
                   (array_agg(jsonb_build_object('valor_fixo', i.valor_fixo, 'placa_fixo', i.placa_fixo, 'fx1_qtd', i.fx1_qtd, 'fx1_valor', i.fx1_valor, 'fx2_qtd', i.fx2_qtd, 'fx2_valor', i.fx2_valor, 'faixa_modo', i.faixa_modo, 'desconto_pct', i.desconto_pct) order by (i.fx1_valor is null and i.valor_fixo is null and i.placa_fixo is null), i.id))[1] as preco,
                   (select coalesce(jsonb_agg(jsonb_build_object('valor', ki.kit_valor, 'qtd', ki.kit_qtd, 'isento', ki.kit_isento) order by ki.kit_valor), '[]'::jsonb) from public.fat_itens ki where ki.contrato = p_numero and ki.codigo_produto is not distinct from i.codigo_produto and ki.kit_contrato and ki.status = 'ATIVO') as kits
              from public.fat_itens i where i.contrato = p_numero and i.status in ('ATIVO', 'SUSPENSO') and i.pontual_em is null group by i.codigo_produto) g
    union all
    select jsonb_build_object('codigo_produto', t.codigo_produto, 'produto', t.produto, 'modo', t.modo, 'origem', 'modelo', 'itens', 0, 'unidades', 0, 'valor_calculado', null,
             'preco', jsonb_build_object('valor_fixo', t.valor_fixo, 'placa_fixo', t.placa_fixo, 'fx1_qtd', t.fx1_qtd, 'fx1_valor', t.fx1_valor, 'fx2_qtd', t.fx2_qtd, 'fx2_valor', t.fx2_valor, 'faixa_modo', t.faixa_modo, 'desconto_pct', t.desconto_pct), 'kits', '[]'::jsonb)
      from public.contrato_servicos t where t.contrato = p_numero
       and not exists (select 1 from public.fat_itens i where i.contrato = p_numero and i.codigo_produto = t.codigo_produto and i.status in ('ATIVO', 'SUSPENSO'))
  ) z(s);
  v_nsrv := jsonb_array_length(v_serv);

  -- unidades e empresas do Opslog vinculadas
  select coalesce(jsonb_agg(jsonb_build_object('cod_empresa', u.cod_empresa, 'empresa', u.empresa, 'cod_unidade', u.cod_unidade, 'unidade', u.unidade, 'placas', u.placas, 'servicos', u.servicos) order by u.empresa, u.unidade), '[]'::jsonb), count(*)::int into v_und, v_nund
    from (select x.cod_empresa, x.cod_unidade, coalesce(max(i.empresa), max(us.empresa)) as empresa, coalesce(max(i.unidade), max(us.unidade)) as unidade, max(us.placas) as placas,
                 count(distinct i.codigo_produto) filter (where i.status in ('ATIVO', 'SUSPENSO'))::int as servicos
            from (select l.cod_empresa, l.cod_unidade from public.fat_unidade_contrato l where l.contrato = p_numero
                  union select i2.cod_empresa, i2.cod_unidade from public.fat_itens i2 where i2.contrato = p_numero and i2.cod_unidade is not null and i2.status in ('ATIVO', 'SUSPENSO')) x
            left join public.fat_itens i on i.cod_empresa = x.cod_empresa and i.cod_unidade = x.cod_unidade and i.contrato = p_numero
            left join public.fat_uso us on us.competencia = v_comp and us.cod_empresa = x.cod_empresa and us.cod_unidade = x.cod_unidade
           group by x.cod_empresa, x.cod_unidade) u;
  select coalesce(jsonb_agg(distinct jsonb_build_object('cod_empresa', o.cod_empresa, 'codigo_omie', o.codigo_omie, 'cnpj', o.cnpj, 'observacao', o.observacao)), '[]'::jsonb) into v_emp from public.fat_empresa_omie o where o.codigo_omie = p_numero;
  select round(sum(l.valor_calc) filter (where l.cobra), 2) into v_calc from public.fat_linhas l where l.competencia = v_comp and l.contrato = p_numero;

  -- divergências baratas (as pesadas vêm de fn_contrato_apontamentos)
  if k.situacao = 'Ativo' and v_nsrv = 0 then v_diag := v_diag || jsonb_build_array(jsonb_build_object('tipo', 'sem_servico', 'gravidade', 'alerta', 'texto', 'Contrato ativo sem nenhum serviço cadastrado.')); end if;
  if k.situacao = 'Ativo' and v_nsrv > 0 and v_nund = 0 then v_diag := v_diag || jsonb_build_array(jsonb_build_object('tipo', 'sem_unidade', 'gravidade', 'info', 'texto', 'Nenhuma unidade vinculada: vincule pela conciliação do consolidado do Opslog (Cálculo de faturamento → Vincular unidades).')); end if;
  if exists (select 1 from public.contrato_servicos t where t.contrato = p_numero and not exists (select 1 from public.fat_itens i where i.contrato = p_numero and i.codigo_produto = t.codigo_produto and i.status in ('ATIVO', 'SUSPENSO'))) and v_nund > 0 then
    v_diag := v_diag || jsonb_build_array(jsonb_build_object('tipo', 'servico_sem_item', 'gravidade', 'alerta', 'texto', 'Há serviço do contrato ainda sem itens nas unidades vinculadas: use “Aplicar aos itens das unidades”.'));
  end if;
  if k.situacao = 'Ativo' and k.vigencia_final is not null and k.vigencia_final < current_date then v_diag := v_diag || jsonb_build_array(jsonb_build_object('tipo', 'vigencia_vencida', 'gravidade', 'alerta', 'texto', 'Contrato ativo com a vigência vencida em ' || to_char(k.vigencia_final, 'DD/MM/YYYY') || '.')); end if;
  if k.situacao = 'Ativo' and (v_perfil.indice is null or v_perfil.modelo_renovacao is null) then v_diag := v_diag || jsonb_build_array(jsonb_build_object('tipo', 'sem_renovacao', 'gravidade', 'alerta', 'texto', 'Índice ou tipo de renovação não informado: a renovação não consegue calcular o reajuste.')); end if;
  if k.situacao = 'Ativo' and k.fidelidade_meses is null then v_diag := v_diag || jsonb_build_array(jsonb_build_object('tipo', 'sem_fidelidade', 'gravidade', 'info', 'texto', 'Fidelidade do cliente não informada (0 = sem fidelidade).')); end if;
  if k.situacao = 'Cancelado' and k.fidelidade_meses > 0 and (coalesce(k.fidelidade_inicio, k.vigencia_inicial) + (k.fidelidade_meses::text || ' months')::interval)::date > current_date then
    v_diag := v_diag || jsonb_build_array(jsonb_build_object('tipo', 'cancelado_na_fidelidade', 'gravidade', 'alerta', 'texto', 'Contrato cancelado dentro da fidelidade (vai até ' || to_char((coalesce(k.fidelidade_inicio, k.vigencia_inicial) + (k.fidelidade_meses::text || ' months')::interval)::date, 'DD/MM/YYYY') || '): conferir multa ou condição de saída.'));
  end if;
  if k.situacao = 'Ativo' and v_proj is null then v_diag := v_diag || jsonb_build_array(jsonb_build_object('tipo', 'sem_projeto', 'gravidade', 'alerta', 'texto', 'Projeto no Omie não informado.')); end if;
  if k.situacao = 'Ativo' and v_calc is not null and k.valor_mensal > 0 and abs(k.valor_mensal - v_calc) > 1 then
    v_diag := v_diag || jsonb_build_array(jsonb_build_object('tipo', 'valor_diverge', 'gravidade', 'alerta', 'texto', 'Valor do contrato no Omie R$ ' || public.fat_brl(k.valor_mensal) || ' × calculado no ProFin R$ ' || public.fat_brl(v_calc) || ' (' || to_char(v_comp, 'MM/YYYY') || ').'));
  end if;
  if exists (select 1 from public.fat_empresa_omie o where o.codigo_omie = p_numero and o.cnpj is not null and regexp_replace(o.cnpj, '\D', '', 'g') <> k.cnpj) then
    v_diag := v_diag || jsonb_build_array(jsonb_build_object('tipo', 'cnpj_empresa', 'gravidade', 'alerta', 'texto', 'O CNPJ vinculado à empresa do Opslog é diferente do CNPJ do contrato.'));
  end if;
  if exists (select 1 from public.contratos o where o.cnpj = k.cnpj and o.numero <> p_numero and o.situacao = 'Ativo') and k.situacao = 'Ativo' then
    v_diag := v_diag || jsonb_build_array(jsonb_build_object('tipo', 'outro_contrato', 'gravidade', 'info', 'texto', 'O cliente tem outros contratos ativos (veja a lista abaixo).'));
  end if;

  v_res := jsonb_build_object(
    'contrato', to_jsonb(k) || jsonb_build_object('projeto_omie', v_proj, 'fidelidade_fim', case when k.fidelidade_meses > 0 then (coalesce(k.fidelidade_inicio, k.vigencia_inicial) + (k.fidelidade_meses::text || ' months')::interval)::date end),
    'cliente', to_jsonb(cl),
    'outros_contratos', (select coalesce(jsonb_agg(jsonb_build_object('numero', o.numero, 'situacao', o.situacao, 'valor_mensal', o.valor_mensal, 'vigencia_final', o.vigencia_final) order by o.numero), '[]'::jsonb) from public.contratos o where o.cnpj = k.cnpj and o.numero <> p_numero),
    'renovacao', jsonb_build_object('perfil', to_jsonb(v_perfil),
      'ciclos', (select coalesce(jsonb_agg(to_jsonb(c) order by c.competencia desc), '[]'::jsonb) from (select rc.competencia, rc.vigencia_final_original, rc.valor_antigo, rc.valor_novo_aplicado, rc.valor_novo_manual, rc.indice, rc.taxa_aplicada, rc.nova_vigencia from public.renovacao_ciclos rc where rc.numero_contrato = p_numero order by rc.competencia desc limit 6) c)),
    'concessoes', (select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'tipo', c.bloco, 'pct', c.pct, 'qtd_parcelas', c.qtd_parcelas, 'mes_inicio', c.mes_inicio, 'situacao', c.situacao, 'modulos', c.modulos) order by c.mes_inicio desc), '[]'::jsonb)
                     from public.concessoes c where c.contrato = p_numero or (c.contrato is null and c.cnpj = k.cnpj)),
    'anual', (select to_jsonb(a) from public.anuais_contratos a where a.contrato = p_numero),
    'servicos', v_serv, 'unidades', v_und, 'empresas_omie', v_emp,
    'faturamento', jsonb_build_object('competencia', v_comp, 'calculado', v_calc,
      'titulos', (select coalesce(jsonb_agg(jsonb_build_object('emissao', t.emissao, 'nota_fiscal', t.nota_fiscal, 'valor', t.valor_conta, 'situacao', t.situacao, 'vencimento', t.vencimento) order by t.emissao desc), '[]'::jsonb)
                    from (select * from public.titulos tt where tt.numero_contrato = p_numero order by tt.emissao desc nulls last limit 8) t)),
    'divergencias', v_diag,
    'historico_status', (select coalesce(jsonb_agg(jsonb_build_object('de', h.de, 'para', h.para, 'origem', h.origem, 'em', h.em, 'por_nome', h.por_nome) order by h.em desc), '[]'::jsonb) from (select * from public.contrato_situacao_historico hh where hh.contrato = p_numero order by hh.em desc limit 8) h));
  return v_res;
end $$;

create table if not exists public.contratos_excluidos (
  id          bigint generated always as identity primary key,
  numero      text not null,
  snapshot    jsonb not null,
  excluido_em timestamptz not null default now(),
  excluido_por uuid,
  excluido_por_nome text
);
alter table public.contratos_excluidos enable row level security;
drop policy if exists contratos_excluidos_select on public.contratos_excluidos;
create policy contratos_excluidos_select on public.contratos_excluidos for select to authenticated using ((select public.has_role('admin')));

create or replace function public.fn_contrato_exclusao_bloqueios(p_numero text) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'existe', exists (select 1 from public.contratos where numero = p_numero),
    'titulos', (select count(*) from public.titulos t where t.numero_contrato = p_numero),
    'linhas', (select count(*) from public.fat_linhas l where l.contrato = p_numero),
    'concessoes', (select count(*) from public.concessoes c where c.contrato = p_numero),
    'anual', exists (select 1 from public.anuais_contratos a where a.contrato = p_numero),
    'ciclos', (select count(*) from public.renovacao_ciclos r where r.numero_contrato = p_numero),
    'itens', (select count(*) from public.fat_itens i where i.contrato = p_numero),
    'servicos', (select count(*) from public.contrato_servicos s where s.contrato = p_numero),
    'unidades', (select count(*) from public.fat_unidade_contrato u where u.contrato = p_numero))
$$;

create or replace function public.contrato_excluir(p_numero text, p_confirmacao text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare b jsonb; k public.contratos; v_nome text; v_itens int;
begin
  if not public.has_role('admin') then raise exception 'Só o administrador exclui contratos.' using errcode = '42501'; end if;
  select * into k from public.contratos where numero = p_numero;
  if not found then raise exception 'O contrato % não existe.', p_numero; end if;
  if p_confirmacao is distinct from p_numero then raise exception 'A confirmação não confere com o número do contrato: digite exatamente %.', p_numero; end if;
  b := public.fn_contrato_exclusao_bloqueios(p_numero);
  if (b ->> 'titulos')::int > 0 then raise exception 'O contrato tem % título(s) emitido(s): não pode ser excluído. Mude o status para Cancelado.', b ->> 'titulos'; end if;
  if (b ->> 'linhas')::int > 0 then raise exception 'O contrato já tem faturamento calculado: não pode ser excluído. Mude o status para Cancelado.'; end if;
  if (b ->> 'concessoes')::int > 0 then raise exception 'O contrato tem concessão de desconto/isenção: não pode ser excluído.'; end if;
  if (b ->> 'anual')::boolean then raise exception 'O contrato é anual (Contratos anuais): não pode ser excluído.'; end if;

  select coalesce(p.nome, p.email) into v_nome from public.profiles p where p.id = auth.uid();
  insert into public.contratos_excluidos (numero, snapshot, excluido_por, excluido_por_nome)
  values (p_numero, jsonb_build_object(
    'contrato', to_jsonb(k),
    'cliente', (select to_jsonb(c) from public.clientes c where c.cnpj = k.cnpj),
    'perfil_renovacao', (select to_jsonb(r) from public.renovacao_perfil r where r.numero_contrato = p_numero),
    'ciclos_renovacao', (select coalesce(jsonb_agg(to_jsonb(r)), '[]'::jsonb) from public.renovacao_ciclos r where r.numero_contrato = p_numero),
    'projeto_omie', (select projeto_omie from public.fat_contrato_projeto where contrato = p_numero),
    'servicos', (select coalesce(jsonb_agg(to_jsonb(s)), '[]'::jsonb) from public.contrato_servicos s where s.contrato = p_numero),
    'itens', (select coalesce(jsonb_agg(to_jsonb(i)), '[]'::jsonb) from public.fat_itens i where i.contrato = p_numero),
    'unidades', (select coalesce(jsonb_agg(to_jsonb(u)), '[]'::jsonb) from public.fat_unidade_contrato u where u.contrato = p_numero),
    'empresas_omie', (select coalesce(jsonb_agg(to_jsonb(o)), '[]'::jsonb) from public.fat_empresa_omie o where o.codigo_omie = p_numero)),
    auth.uid(), v_nome);

  delete from public.fat_andamento where contrato = p_numero;
  delete from public.fat_vinculo_revisoes where contrato = p_numero;
  delete from public.fat_empresa_omie where codigo_omie = p_numero;
  delete from public.fat_unidade_contrato where contrato = p_numero;
  delete from public.fat_contrato_projeto where contrato = p_numero;
  delete from public.fat_itens where contrato = p_numero;
  get diagnostics v_itens = row_count;
  delete from public.contratos where numero = p_numero;   -- apaga em cascata o perfil, os ciclos de renovação e o modelo de serviços
  return jsonb_build_object('numero', p_numero, 'itens_apagados', v_itens);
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

notify pgrst, 'reload schema';

-- ProFin — atualização 0152 (Índice, tipo de renovação e pagamento informados no contrato chegam ao ciclo de renovação em aberto). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0152 — Índice, tipo de renovação e pagamento informados no contrato também chegam ao ciclo de renovação em aberto.
-- Problema: contrato_atualizar (ficha e fila “Resolver pendências”) gravava só o perfil de renovação do contrato; o cartão de Renovações lê a cópia que fica no ciclo já aberto,
-- então o que era informado (principalmente o pagamento, que não é obrigatório) “salvava” e não aparecia lá, e o contrato seguia como perfil incompleto.
-- Agora, ao salvar índice, tipo de renovação ou pagamento, os ciclos ainda não aplicados (sem valor novo aplicado) do contrato recebem o valor SÓ nos campos que estiverem vazios neles:
-- o que já foi escolhido no ciclo não é sobrescrito. O restante da função não muda. Pode ser rodado de novo sem erro.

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
    -- o ciclo de renovação em aberto guarda a própria cópia (é o que o cartão de Renovações mostra): completa o que estiver vazio nele com o que acabou de ser informado
    update public.renovacao_ciclos c set
      indice = coalesce(c.indice, case when p ? 'indice' then nullif(trim(coalesce(p ->> 'indice', '')), '') end),
      tipo_pagamento = coalesce(c.tipo_pagamento, case when p ? 'tipo_pagamento' then nullif(trim(coalesce(p ->> 'tipo_pagamento', '')), '') end),
      modelo_renovacao = coalesce(c.modelo_renovacao, case when p ? 'modelo_renovacao' then nullif(trim(coalesce(p ->> 'modelo_renovacao', '')), '') end)
     where c.numero_contrato = p_numero and c.valor_novo_aplicado is null;
  end if;
  if p ? 'implantacao_valor' or p ? 'implantacao_faturar_em' then perform public._contrato_implantacao_sync(p_numero); end if;
  if v_proj is not null then
    if not public.fat_projeto_valido(v_proj) then raise exception 'Projeto no Omie inválido.'; end if;
    if exists (select 1 from public.fat_itens where contrato = p_numero) then perform public.fat_contrato_projeto_definir(p_numero, v_proj);
    else insert into public.fat_contrato_projeto (contrato, projeto_omie, atualizado_por) values (p_numero, v_proj, auth.uid()) on conflict (contrato) do update set projeto_omie = excluded.projeto_omie; end if;
  end if;
  return jsonb_build_object('numero', p_numero);
end $$;

-- o que já foi salvo antes desta correção: completa os ciclos abertos com o perfil do contrato (só campos vazios)
update public.renovacao_ciclos c set indice = coalesce(c.indice, p.indice), tipo_pagamento = coalesce(c.tipo_pagamento, p.tipo_pagamento), modelo_renovacao = coalesce(c.modelo_renovacao, p.modelo_renovacao)
  from public.renovacao_perfil p
 where p.numero_contrato = c.numero_contrato and c.valor_novo_aplicado is null and (c.indice is null or c.tipo_pagamento is null or c.modelo_renovacao is null);

notify pgrst, 'reload schema';
select public.registrar_versao(152, 'perfil_renovacao_chega_ao_ciclo');

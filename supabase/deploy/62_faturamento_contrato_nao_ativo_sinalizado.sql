-- ProFin — atualização 0062 (faturamento: contrato suspenso/cancelado/inativo é só sinalizado, não é pendência). Para bancos que JÁ rodaram 0061. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0062 — Faturamento: a unidade pode estar em contrato suspenso, cancelado ou inativo no Omie; isso é só SINALIZADO, não é pendência.
--  • fat_vincular_unidades: ao acrescentar/vincular só os itens SEM contrato ou com contrato que NÃO EXISTE nos contratos importados passam para o novo contrato;
--    o item que está em contrato suspenso/cancelado continua nele (antes era trocado).
--  • fat_excecoes: contrato_nao_ativo passa de alerta para informativo (não conta mais em “Para resolver”).
-- Pode ser rodado de novo sem erro.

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
       and ((not p_so_sem_contrato and not p_acrescentar) or i.contrato is null or not exists (select 1 from public.contratos k where k.numero = i.contrato))   -- contrato suspenso ou cancelado no Omie é só sinalizado: o item continua nele
     order by i.id
  loop
    perform public.fat_atualizar_item(r.id, jsonb_build_object('contrato', p_contrato));
    v_n := v_n + 1;
  end loop;
  return jsonb_build_object('unidades', v_u, 'itens', v_n);
end $$;

create or replace function public.fat_excecoes(p_competencia date) returns table (
  chave text, tipo text, severidade text, contrato text, empresa text, unidade text, item_id bigint, detalhe text, revisada boolean, revisao text, nota text)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp, (date_trunc('month', p_competencia) + interval '1 month')::date - 1 as fim),
  it as (select i.*, u.placas as uso_placas, (u.cod_unidade is not null) as tem_uso, u.usada_para
           from public.fat_itens i left join public.fat_uso u on u.competencia = (select comp from c) and u.cod_empresa = i.cod_empresa and u.cod_unidade = i.cod_unidade),
  dup as (select cod_unidade, codigo_produto, modo, count(*) as n from public.fat_itens where status = 'ATIVO' group by 1, 2, 3 having count(*) > 1),
  -- preço concentrado: o contrato e serviço tem preço em um item e outras unidades ativas sem preço próprio
  pr as (select contrato, codigo_produto, min(id) as ref_id from it
          where status = 'ATIVO' and not soma_grupo and (fx1_valor is not null or coalesce(placa_fixo, 0) > 0 or coalesce(valor_fixo, 0) > 0 or coalesce(kit_valor, 0) > 0) group by 1, 2),
  sp as (select contrato, codigo_produto, count(*) as n_sem from it
          where status = 'ATIVO' and not soma_grupo and coalesce(uso_placas, 0) > 0 and fx1_valor is null and coalesce(placa_fixo, 0) = 0 and coalesce(valor_fixo, 0) = 0 and coalesce(kit_valor, 0) = 0 group by 1, 2),
  ex as (
    -- cadastro
    select 'status_vazio'::text as tipo, 'alerta'::text as sev, i.contrato, i.empresa, i.unidade, i.id as item_id, 'Item sem status' as detalhe from it i where i.status is null
    union all select 'modo_vazio', 'alerta', i.contrato, i.empresa, i.unidade, i.id, 'Item ativo sem modo de cobrança (valor ' || coalesce(i.produto, 'sem produto') || ')' from it i where i.status = 'ATIVO' and i.modo is null
    union all select 'modo_descontinuado', 'alerta', i.contrato, i.empresa, i.unidade, i.id, 'Modo PLACA/COLABORADOR foi descontinuado: reclassificar' from it i where i.status = 'ATIVO' and i.modo = 'PLACA/COLABORADOR'
    union all select 'produto_vazio', 'alerta', i.contrato, i.empresa, i.unidade, i.id, 'Item ativo sem código de produto (SRV)' from it i where i.status = 'ATIVO' and i.codigo_produto is null and coalesce(i.modo, '') <> 'SEM COBRANÇA'
    union all select 'modo_incorreto', 'alerta', i.contrato, i.empresa, i.unidade, i.id,
           'Modo PLACA-FAIXA sem faixas, mas com valor por placa (R$ ' || public.fat_brl(i.placa_fixo) || '): trocar o modo para PLACA-FIXO' from it i
     where i.status = 'ATIVO' and i.modo = 'PLACA-FAIXA' and i.fx1_valor is null and coalesce(i.placa_fixo, 0) > 0
    union all select 'faixa_concentrada', 'info', i.contrato, i.empresa, i.unidade, i.id,
           'Preço cadastrado só nesta unidade; ' || sp.n_sem || ' outra(s) unidade(s) do mesmo contrato e serviço têm placas e estão sem preço. Se a cobrança é pela soma das placas, marque “somar placas” nos itens'
      from pr join sp on sp.contrato = pr.contrato and sp.codigo_produto is not distinct from pr.codigo_produto join it i on i.id = pr.ref_id
    union all select 'sem_preco', case when coalesce(i.uso_placas, 0) > 0 or i.modo in ('VALOR FIXO', 'POR KIT') then 'alerta' else 'info' end, i.contrato, i.empresa, i.unidade, i.id,
           'Item ativo (' || i.modo || ') sem o preço necessário no cadastro' from it i
      left join pr on pr.contrato = i.contrato and pr.codigo_produto is not distinct from i.codigo_produto
     where pr.ref_id is null and i.status = 'ATIVO' and not i.soma_grupo and ((i.modo = 'PLACA-FAIXA' and i.fx1_valor is null and coalesce(i.placa_fixo, 0) = 0) or (i.modo = 'PLACA-FIXO' and coalesce(i.placa_fixo, 0) = 0)
            or (i.modo = 'VALOR FIXO' and coalesce(i.valor_fixo, 0) = 0) or (i.modo = 'POR KIT' and (coalesce(i.kit_valor, 0) = 0 or coalesce(i.kit_qtd, 0) = 0)))
    union all select 'sem_contrato', 'alerta', i.contrato, i.empresa, i.unidade, i.id, 'Item ativo sem nº de contrato do Omie' from it i where i.status = 'ATIVO' and (i.contrato is null)
    union all select 'contrato_inexistente', 'alerta', i.contrato, i.empresa, i.unidade, i.id, 'Contrato ' || i.contrato || ' não existe nos contratos importados do Omie' from it i
     where i.status = 'ATIVO' and i.contrato is not null and not exists (select 1 from public.contratos k where k.numero = i.contrato)
    union all select 'contrato_nao_ativo', 'info', i.contrato, i.empresa, i.unidade, i.id, 'Item ativo em contrato ' || lower(k.situacao) || ' no Omie' from it i join public.contratos k on k.numero = i.contrato
     where i.status = 'ATIVO' and k.situacao <> 'Ativo'
    union all select 'inicio_futuro', 'info', i.contrato, i.empresa, i.unidade, i.id, 'Início da cobrança em ' || to_char(i.inicio_cobranca, 'DD/MM/YYYY') || ': ainda não fatura' from it i, c where i.status = 'ATIVO' and i.inicio_cobranca > c.fim
    union all select 'duplicidade', 'info', i.contrato, i.empresa, i.unidade, i.id, 'Há ' || d.n || ' itens ativos iguais (unidade, serviço e modo): conferir duplicidade' from it i join dup d on d.cod_unidade = i.cod_unidade and d.codigo_produto is not distinct from i.codigo_produto and d.modo is not distinct from i.modo where i.status = 'ATIVO'
    union all select 'obs_regra', 'info', i.contrato, i.empresa, i.unidade, i.id, 'Observação indica regra (' || left(i.observacao, 70) || '): conferir se está no cadastro (soma de placas ou desconto)' from it i
     where i.status = 'ATIVO' and not i.revisado and i.observacao ~* '(desconto|isen[cç]|cortesia|gratuit)' and i.desconto_pct is null
    union all select 'soma_placas_obs', 'info', i.contrato, i.empresa, i.unidade, i.id, 'Observação pede soma de placas, mas o item não está marcado para somar' from it i
     where i.status = 'ATIVO' and not i.soma_grupo and i.observacao ~* '(some|soma|somar|somando)[^.]{0,45}placas'
    -- uso × cadastro
    union all select 'ativo_sem_uso', 'alerta', i.contrato, i.empresa, i.unidade, i.id, 'Item ativo (' || i.modo || ') sem a unidade no consolidado do mês: placas desconhecidas' from it i
     where i.status = 'ATIVO' and not i.tem_uso and i.modo in ('PLACA-FAIXA', 'PLACA-FIXO')
    union all select 'ativo_placas_zero', 'info', i.contrato, i.empresa, i.unidade, i.id, 'Item ativo (' || i.modo || ') com 0 placas no mês' from it i
     where i.status = 'ATIVO' and i.tem_uso and coalesce(i.uso_placas, 0) = 0 and i.modo in ('PLACA-FAIXA', 'PLACA-FIXO')
    union all select 'ativo_fora_operacao', 'alerta', i.contrato, i.empresa, i.unidade, i.id, 'Opslog marca a unidade como ' || i.usada_para || ', mas o item está ATIVO e cobrando' from it i
     where i.status = 'ATIVO' and i.tem_uso and i.usada_para is not null and i.usada_para <> 'OPERACIONAL'
    union all select 'uso_sem_cobranca', case when i.status in ('EM TESTES', 'SUSPENSO') then 'alerta' else 'info' end, i.contrato, i.empresa, i.unidade, i.id,
           'Unidade operacional com ' || i.uso_placas || ' placas, mas o item está ' || coalesce(i.status, 'sem status') || ': ' ||
           case i.status
             when 'SUSPENSO' then 'confirmar se o contrato continua bloqueado de fato; se voltou a operar, reativar (ATIVO); se não, INATIVO'
             when 'INATIVO' then 'verificar o contrato; se for cancelamento, conferir o prazo de aviso prévio e, se já passou, avisar o CX'
             when 'CANCELADO' then 'verificar o prazo de aviso prévio do cancelamento e, se já passou, avisar o CX'
             when 'EM TESTES' then 'decidir caso a caso se já entra na cobrança; se sim, mudar para ATIVO'
             else 'conferir se já deve entrar na cobrança' end
      from it i
     where i.tem_uso and i.usada_para = 'OPERACIONAL' and coalesce(i.uso_placas, 0) > 0 and i.status in ('INATIVO', 'EM TESTES', 'SUSPENSO', 'IMPLANTAÇÃO', 'CANCELADO')
       and not exists (select 1 from public.fat_itens o where o.cod_empresa = i.cod_empresa and o.cod_unidade = i.cod_unidade and o.status = 'ATIVO')
       and i.id = (select min(o.id) from public.fat_itens o where o.cod_empresa = i.cod_empresa and o.cod_unidade = i.cod_unidade)
    union all select 'unidade_nova', case when coalesce(u.usada_para, '') = 'OPERACIONAL' and coalesce(u.placas, 0) > 0 then 'alerta' else 'info' end, null, u.empresa, u.unidade, null::bigint,
           'Unidade do Opslog (' || coalesce(u.placas, 0) || ' placas, ' || coalesce(u.usada_para, '?') || ') que não está no cadastro: cadastrar com os serviços contratados, alinhando antes com o Atendimento qual módulo a unidade usa'
      from public.fat_uso u, c where u.competencia = c.comp
       and not exists (select 1 from public.fat_itens i where i.cod_empresa = u.cod_empresa and i.cod_unidade = u.cod_unidade)
    union all select 'divergencia_prova', 'info', k.contrato, k.cliente, 'contrato', null::bigint, 'Prova real digitada na planilha R$ ' || public.fat_brl(k.prova_real) || ' × calculado pelo ProFin R$ ' || public.fat_brl(k.valor_novo)
      from public.vw_fat_contratos k, c where k.competencia = c.comp and k.prova_real > 0 and abs(k.valor_novo - k.prova_real) > 1 and k.pendentes_manuais = 0
    -- vínculo com o relatório de serviços do Omie (contratos importados): o contrato ativo precisa ter item ativo no cadastro, e o item ativo precisa de contrato ativo
    union all select 'contrato_sem_item_ativo', 'alerta', k.numero, coalesce(cl.nome_fantasia, cl.razao_social), k.numero, null::bigint,
           'Contrato ativo no Omie (R$ ' || public.fat_brl(k.valor_mensal) || ') sem nenhum item ativo no cadastro: cadastre os serviços ou confira se o contrato deve continuar ativo'
      from public.contratos k left join public.clientes cl on cl.cnpj = k.cnpj
     where k.situacao = 'Ativo' and not exists (select 1 from public.fat_itens i where i.contrato = k.numero and i.status = 'ATIVO')
    union all select 'manual_pendente', 'alerta', l.contrato, l.empresa, l.unidade, l.item_id, 'Linha manual (' || coalesce(l.projeto_omie, l.modo) || ') sem valor no ciclo; referência calculada R$ ' || public.fat_brl(l.valor_calc)
      from public.vw_fat_linhas l, c where l.competencia = c.comp and l.pendente_manual
         and not exists (select 1 from public.anuais_contratos an where an.contrato = l.contrato and an.situacao = 'Ativo' and not (extract(month from c.comp)::int = any(an.meses_faturamento))))
  select e.tipo || ':' || coalesce(e.item_id::text, e.empresa || '/' || e.unidade), e.tipo, e.sev, e.contrato, e.empresa, e.unidade, e.item_id, e.detalhe,
         (r.chave is not null), r.status, r.nota
    from ex e left join public.fat_revisoes r on r.competencia = (select comp from c) and r.chave = e.tipo || ':' || coalesce(e.item_id::text, e.empresa || '/' || e.unidade)
   -- ordem total: a leitura em páginas de 1.000 linhas (limite do PostgREST) não pode repetir nem pular exceções
   order by e.tipo, 1, e.detalhe
$$;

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

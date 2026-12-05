-- ProFin — atualização 0090 (faturamento: cadastrar as unidades vinculadas nos serviços que o contrato já tem; sem contrato = sem serviço). Para bancos que JÁ rodaram 0089. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0090 — Faturamento: cadastrar as unidades já vinculadas a um contrato nos serviços que o contrato JÁ tem.
-- fat_contrato_aplicar_servicos(contrato, unidades, codigos) acrescenta as unidades escolhidas em cada serviço do contrato (todos, ou só os códigos informados), com o mesmo
-- modo e preço do serviço (a mesma regra de fat_servico_unidades_definir). Diferente dela, NÃO retira ninguém: as unidades que já têm o serviço seguem como estão.
--   • serviço do contrato = os que já têm unidade ativa/suspensa e os do modelo do contrato; kits (linhas do contrato) e itens pontuais (implantação) não entram;
--   • a unidade é vinculada ao contrato (acrescentando, sem tirar de outro contrato) se ainda não estava;
--   • unidade que já tem o serviço ativo não é duplicada; serviço inativo da unidade é reativado.
-- Devolve {servicos, unidades, criados, reativados, mantidos}. Pode ser rodado de novo sem erro (repetir a chamada não cria nada de novo).

create or replace function public.fat_contrato_aplicar_servicos(p_contrato text, p_unidades jsonb, p_codigos text[] default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_cod text; v_lista jsonb; r jsonb; v_srv int := 0; v_cri int := 0; v_rea int := 0; v_man int := 0; v_un int;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para corrigir o cadastro do faturamento.' using errcode = '42501'; end if;
  if not exists (select 1 from public.contratos k where k.numero = p_contrato) then raise exception 'O contrato % não está nos contratos importados do Omie.', p_contrato; end if;
  if p_unidades is null or jsonb_typeof(p_unidades) <> 'array' or jsonb_array_length(p_unidades) = 0 then raise exception 'Escolha ao menos uma unidade.'; end if;
  select count(*) into v_un from (select distinct x.cod_empresa, x.cod_unidade from jsonb_to_recordset(p_unidades) as x(cod_empresa int, cod_unidade int) where x.cod_empresa is not null and x.cod_unidade is not null) d;

  perform public.fat_vincular_unidades(p_unidades, p_contrato, false, true, true);

  for v_cod in
    select s.codigo from (
      select i.codigo_produto as codigo from public.fat_itens i
       where i.contrato = p_contrato and i.status in ('ATIVO', 'SUSPENSO') and i.cod_unidade is not null and not i.kit_contrato and i.pontual_em is null and i.modo <> 'POR KIT'
      union
      select t.codigo_produto from public.contrato_servicos t where t.contrato = p_contrato) s
     where s.codigo is not null and (p_codigos is null or s.codigo = any (p_codigos))
     order by s.codigo
  loop
    select coalesce(jsonb_agg(jsonb_build_object('cod_empresa', u.cod_empresa, 'cod_unidade', u.cod_unidade)), '[]'::jsonb) into v_lista from (
      select i.cod_empresa, i.cod_unidade from public.fat_itens i
       where i.contrato = p_contrato and i.codigo_produto = v_cod and i.status in ('ATIVO', 'SUSPENSO') and i.cod_unidade is not null and not i.kit_contrato
      union
      select x.cod_empresa, x.cod_unidade from jsonb_to_recordset(p_unidades) as x(cod_empresa int, cod_unidade int) where x.cod_empresa is not null and x.cod_unidade is not null) u;
    r := public.fat_servico_unidades_definir(p_contrato, v_cod, v_lista, 'ATIVO');
    v_srv := v_srv + 1; v_cri := v_cri + (r ->> 'criados')::int; v_rea := v_rea + (r ->> 'reativados')::int; v_man := v_man + (r ->> 'mantidos')::int;
  end loop;
  return jsonb_build_object('servicos', v_srv, 'unidades', v_un, 'criados', v_cri, 'reativados', v_rea, 'mantidos', v_man);
end $$;

-- Sem contrato = não tem serviço: a exceção “unidade nova” só é alerta (a cadastrar serviços) quando a unidade já está vinculada a contrato ATIVO ou SUSPENSO.
-- Unidade sem contrato (ainda por vincular, concluída sem contrato ou só em contrato cancelado) não tem serviço para cadastrar: fica como informação; o que falta nela é o vínculo,
-- que o passo “unidades sem contrato” já cobra. Só fat_excecoes muda.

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
    union all select 'modo_incorreto', 'alerta', i.contrato, i.empresa, i.unidade, i.id,
           'Modo PLACA-FIXO sem valor por placa, mas com faixas preenchidas: trocar o modo para PLACA-FAIXA (o cálculo já trata como faixa)' from it i
     where i.status = 'ATIVO' and i.modo = 'PLACA-FIXO' and coalesce(i.placa_fixo, 0) = 0 and i.fx1_valor is not null
    union all select 'faixa_concentrada', 'info', i.contrato, i.empresa, i.unidade, i.id,
           'Preço cadastrado só nesta unidade; ' || sp.n_sem || ' outra(s) unidade(s) do mesmo contrato e serviço têm placas e estão sem preço. Se a cobrança é pela soma das placas, marque “somar placas” nos itens'
      from pr join sp on sp.contrato = pr.contrato and sp.codigo_produto is not distinct from pr.codigo_produto join it i on i.id = pr.ref_id
     where i.faixa_por_unidade   -- na regra (soma das placas) preço em um item só é o normal; só é aviso quando a cobrança é por unidade
    union all select 'sem_preco', case when coalesce(i.uso_placas, 0) > 0 or i.modo in ('VALOR FIXO', 'POR KIT') then 'alerta' else 'info' end, i.contrato, i.empresa, i.unidade, i.id,
           'Item ativo (' || i.modo || ') sem o preço necessário no cadastro' from it i
      left join pr on pr.contrato = i.contrato and pr.codigo_produto is not distinct from i.codigo_produto
     where pr.ref_id is null and i.status = 'ATIVO' and not i.soma_grupo and ((i.modo = 'PLACA-FAIXA' and i.fx1_valor is null and coalesce(i.placa_fixo, 0) = 0) or (i.modo = 'PLACA-FIXO' and coalesce(i.placa_fixo, 0) = 0)
            or (i.modo = 'VALOR FIXO' and coalesce(i.valor_fixo, 0) = 0) or (i.modo = 'POR KIT' and (coalesce(i.kit_valor, 0) = 0 or coalesce(i.kit_qtd, 0) = 0)))
    union all select 'sem_contrato', 'alerta', i.contrato, i.empresa, i.unidade, i.id, 'Item ativo sem nº de contrato do Omie' from it i where i.status = 'ATIVO' and (i.contrato is null) and (i.usada_para is null or upper(i.usada_para) = 'OPERACIONAL')
       and not exists (select 1 from public.fat_unidade_sem_vinculo sv where sv.cod_empresa = i.cod_empresa and sv.cod_unidade = i.cod_unidade)
    union all select 'contrato_inexistente', 'alerta', i.contrato, i.empresa, i.unidade, i.id, 'Contrato ' || i.contrato || ' não existe nos contratos importados do Omie' from it i
     where i.status = 'ATIVO' and i.contrato is not null and not exists (select 1 from public.contratos k where k.numero = i.contrato)
    union all select 'contrato_nao_ativo', 'info', i.contrato, i.empresa, i.unidade, i.id, 'Item ativo em contrato ' || lower(k.situacao) || ' no Omie' from it i join public.contratos k on k.numero = i.contrato
     where i.status = 'ATIVO' and k.situacao <> 'Ativo'
    union all select 'inicio_futuro', 'info', i.contrato, i.empresa, i.unidade, i.id, 'Início da cobrança em ' || to_char(i.inicio_cobranca, 'DD/MM/YYYY') || ': ainda não fatura' from it i, c where i.status = 'ATIVO' and i.inicio_cobranca > c.fim
    union all select 'duplicidade', 'info', i.contrato, i.empresa, i.unidade, i.id, 'Há ' || d.n || ' itens ativos iguais (unidade, serviço e modo): conferir duplicidade' from it i join dup d on d.cod_unidade = i.cod_unidade and d.codigo_produto is not distinct from i.codigo_produto and d.modo is not distinct from i.modo where i.status = 'ATIVO'
    union all select 'obs_regra', 'info', i.contrato, i.empresa, i.unidade, i.id, 'Observação indica regra (' || left(i.observacao, 70) || '): conferir se está no cadastro (soma de placas ou desconto)' from it i
     where i.status = 'ATIVO' and not i.revisado and not i.kit_isento and i.observacao ~* '(desconto|isen[cç]|cortesia|gratuit)' and i.desconto_pct is null
    union all select 'soma_placas_obs', 'info', i.contrato, i.empresa, i.unidade, i.id, 'Observação pede soma de placas, mas o item está marcado para cobrar por unidade (exceção)' from it i
     where i.status = 'ATIVO' and not i.soma_grupo and i.faixa_por_unidade and i.observacao ~* '(some|soma|somar|somando)[^.]{0,45}placas'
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
    union all select 'unidade_nova', case when coalesce(u.usada_para, '') = 'OPERACIONAL' and coalesce(u.placas, 0) > 0
                                          and exists (select 1 from public.fat_unidade_contrato lk join public.contratos kk on kk.numero = lk.contrato
                                                       where lk.cod_empresa = u.cod_empresa and lk.cod_unidade = u.cod_unidade and kk.situacao in ('Ativo', 'Suspenso')) then 'alerta' else 'info' end, null, u.empresa, u.unidade, null::bigint,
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

notify pgrst, 'reload schema';

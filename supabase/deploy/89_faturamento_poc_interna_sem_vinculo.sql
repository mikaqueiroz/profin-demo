-- ProFin — atualização 0089 (faturamento: unidade de POC ou de uso interno não precisa de vínculo com contrato). Para bancos que JÁ rodaram 0088. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0089 — Faturamento: unidade de POC ou de uso interno não precisa de vínculo com contrato (enquanto não mudar de status).
-- O consolidado do Opslog traz “USADA PARA”: OPERACIONAL, POC_CLIENTE, TESTES_INTERNOS e APOIO. Unidade cujo uso no mês NÃO é operacional e que não tem contrato
-- sai das pendências de vínculo: aparece na lista como “POC” ou “Interna/apoio” (situação poc / interna), não conta em “unidades sem contrato” do passo a passo e o item
-- ativo sem contrato dela não vira alerta de exceção. Se a unidade passar a OPERACIONAL no consolidado (mudou de status), volta a pedir contrato sozinha.
-- Unidade que já tem contrato não muda. Só fn_fat_unidades_contrato (valores novos de situacao) e fat_excecoes mudam. Pode ser rodado de novo sem erro.

create or replace function public.fn_fat_unidades_contrato(p_competencia date) returns table (
  cod_empresa int, cod_unidade int, empresa text, unidade text, usada_para text, nova boolean, itens_ativos int, placas int, contratos text[], situacao text, sugestao text, sugestao_motivo text)
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp),
  ativos as (
    select i.cod_empresa, i.cod_unidade, max(i.empresa) as empresa, max(i.unidade) as unidade, count(*)::int as itens_ativos,
           array_remove(array_agg(distinct i.contrato), null) as contratos,
           bool_or(i.contrato is null) as algum_sem
      from public.fat_itens i where i.status = 'ATIVO' and i.cod_unidade is not null group by i.cod_empresa, i.cod_unidade),
  -- unidades do consolidado do mês que ainda não existem no cadastro (nenhum item)
  novas as (
    select u.cod_empresa, u.cod_unidade, u.empresa, u.unidade
      from public.fat_uso u
     where u.competencia = (select comp from c) and not exists (select 1 from public.fat_itens i where i.cod_empresa = u.cod_empresa and i.cod_unidade = u.cod_unidade)),
  base as (
    select a.cod_empresa, a.cod_unidade, a.empresa, a.unidade, false as nova, a.itens_ativos, a.contratos, a.algum_sem from ativos a
    union all
    select n.cod_empresa, n.cod_unidade, n.empresa, n.unidade, true, 0, '{}'::text[], true from novas n),
  lk as (select l.cod_empresa, l.cod_unidade, array_agg(l.contrato order by l.contrato) as contratos from public.fat_unidade_contrato l group by l.cod_empresa, l.cod_unidade),
  und as (
    select b.cod_empresa, b.cod_unidade, b.empresa, b.unidade, b.nova, b.itens_ativos,
           (select array_agg(distinct x order by x) from unnest(array_remove(b.contratos || coalesce(lk.contratos, '{}'::text[]), null)) x) as contratos,
           (case when b.nova then lk.contratos is null else b.algum_sem end) as algum_sem
      from base b left join lk on lk.cod_empresa = b.cod_empresa and lk.cod_unidade = b.cod_unidade),
  -- 1) código da empresa ligado a contrato no cadastro de Empresas: o melhor nível (ativo, suspenso, cancelado) e só se for um único
  emo as (
    select x.cod_empresa, (array_agg(x.numero order by x.numero))[1] as contrato, (array_agg(x.situacao order by x.numero))[1] as situacao, count(*) as qtd
      from (select o.cod_empresa, k.numero, k.situacao, min(case k.situacao when 'Ativo' then 0 when 'Suspenso' then 1 else 2 end) over (partition by o.cod_empresa) as melhor,
                   case k.situacao when 'Ativo' then 0 when 'Suspenso' then 1 else 2 end as nivel
              from public.fat_empresa_omie o join public.contratos k on k.numero = o.codigo_omie) x
     where x.nivel = x.melhor group by x.cod_empresa),
  -- 2) contrato das outras unidades da mesma empresa (de qualquer situação), contado UMA vez por empresa e contrato
  emp_ctr as (
    select x.cod_empresa, x.contrato, k.situacao, count(distinct x.cod_unidade) as qtd,
           case k.situacao when 'Ativo' then 0 when 'Suspenso' then 1 else 2 end as nivel
      from (select i.contrato, i.cod_empresa, i.cod_unidade from public.fat_itens i where i.contrato is not null and i.cod_unidade is not null
            union select l.contrato, l.cod_empresa, l.cod_unidade from public.fat_unidade_contrato l) x
      join public.contratos k on k.numero = x.contrato
     group by x.cod_empresa, x.contrato, k.situacao),
  viz as (
    select distinct on (u.cod_empresa, u.cod_unidade) u.cod_empresa, u.cod_unidade, e.contrato, e.qtd, e.situacao
      from und u
      join emp_ctr e on e.cod_empresa = u.cod_empresa and not (e.contrato = any (coalesce(u.contratos, '{}'::text[])))
     where u.algum_sem
     order by u.cod_empresa, u.cod_unidade, e.nivel, e.qtd desc, e.contrato),
  -- 3) contrato do Omie cujo cliente tem o mesmo nome da empresa (de qualquer situação; vale o melhor nível, só quando é único): nomes normalizados uma vez só
  cn as materialized (
    select k.numero, k.situacao, case k.situacao when 'Ativo' then 0 when 'Suspenso' then 1 else 2 end as nivel, public.fat_norm(cl.nome_fantasia) as nf, public.fat_norm(cl.razao_social) as rs
      from public.contratos k join public.clientes cl on cl.cnpj = k.cnpj),
  en as materialized (select u.cod_empresa, public.fat_norm(max(u.empresa)) as e from und u where u.algum_sem group by u.cod_empresa),
  nome_emp as (
    select m.cod_empresa, (array_agg(m.numero order by m.numero))[1] as contrato, (array_agg(m.situacao order by m.numero))[1] as situacao, count(*) as qtd
      from (select en.cod_empresa, cn.numero, cn.situacao, cn.nivel, min(cn.nivel) over (partition by en.cod_empresa) as melhor
              from en join cn on length(en.e) >= 5 and (cn.nf = en.e or cn.rs = en.e or (length(cn.nf) >= 5 and starts_with(en.e, cn.nf)))) m
     where m.nivel = m.melhor group by m.cod_empresa),
  nome as (select u.cod_empresa, u.cod_unidade, ne.contrato, ne.qtd, ne.situacao from und u join nome_emp ne on ne.cod_empresa = u.cod_empresa where u.algum_sem)
  select u.cod_empresa, u.cod_unidade, u.empresa, u.unidade, us.usada_para, u.nova, u.itens_ativos, coalesce(us.placas, 0)::int, coalesce(u.contratos, '{}'::text[]),
         case when u.algum_sem and us.usada_para is not null and upper(us.usada_para) <> 'OPERACIONAL' then (case when upper(us.usada_para) like 'POC%' then 'poc' else 'interna' end)
              when u.algum_sem and sv.cod_unidade is not null then 'sem_vinculo'
              when u.algum_sem then 'sem_contrato'
              when exists (select 1 from unnest(u.contratos) x where not exists (select 1 from public.contratos k where k.numero = x)) then 'inexistente'
              when exists (select 1 from unnest(u.contratos) x join public.contratos k on k.numero = x where k.situacao <> 'Ativo') then 'nao_ativo'
              when cardinality(u.contratos) > 1 then 'varios' else 'ok' end,
         case when u.algum_sem and emo.qtd = 1 and not (emo.contrato = any (coalesce(u.contratos, '{}'::text[]))) then emo.contrato
              when viz.contrato is not null then viz.contrato
              when nome.qtd = 1 then nome.contrato end,
         case when u.algum_sem and emo.qtd = 1 and not (emo.contrato = any (coalesce(u.contratos, '{}'::text[]))) then 'Código da empresa já ligado a este contrato no cadastro de Empresas' || case when emo.situacao <> 'Ativo' then ' (contrato ' || lower(emo.situacao) || ')' else '' end
              when viz.contrato is not null then 'Contrato de ' || viz.qtd || ' outra(s) unidade(s) da empresa' || case when viz.situacao <> 'Ativo' then ' (contrato ' || lower(viz.situacao) || ')' else '' end
              when nome.qtd = 1 then 'Nome do cliente no Omie igual ao da empresa' || case when nome.situacao <> 'Ativo' then ' (contrato ' || lower(nome.situacao) || ')' else '' end end
    from und u
    left join public.fat_uso us on us.competencia = (select comp from c) and us.cod_empresa = u.cod_empresa and us.cod_unidade = u.cod_unidade
    left join emo on emo.cod_empresa = u.cod_empresa
    left join viz on viz.cod_empresa = u.cod_empresa and viz.cod_unidade = u.cod_unidade
    left join nome on nome.cod_empresa = u.cod_empresa and nome.cod_unidade = u.cod_unidade
    left join public.fat_unidade_sem_vinculo sv on sv.cod_empresa = u.cod_empresa and sv.cod_unidade = u.cod_unidade
   order by u.empresa, u.unidade, u.cod_empresa, u.cod_unidade
$$;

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
    union all select 'unidade_nova', case when (exists (select 1 from public.fat_unidade_sem_vinculo sv where sv.cod_empresa = u.cod_empresa and sv.cod_unidade = u.cod_unidade)
                     or (exists (select 1 from public.fat_unidade_contrato lk where lk.cod_empresa = u.cod_empresa and lk.cod_unidade = u.cod_unidade)
                         and not exists (select 1 from public.fat_unidade_contrato lk left join public.contratos kk on kk.numero = lk.contrato
                                          where lk.cod_empresa = u.cod_empresa and lk.cod_unidade = u.cod_unidade and coalesce(kk.situacao, '') <> 'Cancelado'))) then 'info'
                                         when coalesce(u.usada_para, '') = 'OPERACIONAL' and coalesce(u.placas, 0) > 0 then 'alerta' else 'info' end, null, u.empresa, u.unidade, null::bigint,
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

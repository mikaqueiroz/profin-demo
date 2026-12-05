-- ProFin — atualização 0181 (qualidade do cadastro na tela Integridade). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0181 — Qualidade do cadastro na tela Integridade: o que, se ficar em branco ou errado, faz o cálculo do faturamento errar.
-- Novas verificações em fn_integridade_vinculos (mostradas na tela Integridade, ordenadas por gravidade):
--   erro    kit ativo sem valor ou quantidade; serviço ativo sem preço para o modo; serviço sem código (SRV); vigência final antes da inicial;
--   alerta  contrato ativo/suspenso sem vigência; contrato anual sem meses ou valor da anuidade; kit ainda por unidade; contrato com serviços e sem tipo no Omie (projeto);
--   info    contrato ativo sem dia ou tipo de faturamento.
-- Só leitura. Pode ser rodado de novo sem erro.

create or replace function public.fn_integridade_vinculos() returns table (codigo text, titulo text, gravidade text, qtd int, exemplos jsonb)
language sql stable as $$
  with comp as (select max(u.competencia) as c from public.fat_uso u),
  nome as (select distinct on (u.cod_empresa) u.cod_empresa, u.empresa from public.fat_uso u order by u.cod_empresa, u.competencia desc),
  vinc as (
    select i.cod_empresa, k.cnpj from public.fat_itens i join public.contratos k on k.numero = i.contrato where i.cod_empresa is not null
    union select l.cod_empresa, k.cnpj from public.fat_unidade_contrato l join public.contratos k on k.numero = l.contrato
    union select o.cod_empresa, k.cnpj from public.fat_empresa_omie o join public.contratos k on k.numero = o.codigo_omie
    union select o.cod_empresa, regexp_replace(o.cnpj, '\D', '', 'g') from public.fat_empresa_omie o where o.cnpj is not null),
  empresas as (select n.cod_empresa from nome n union select i.cod_empresa from public.fat_itens i where i.cod_empresa is not null),
  c1 as (select jsonb_build_object('cod_empresa', v.cod_empresa, 'empresa', (select n.empresa from nome n where n.cod_empresa = v.cod_empresa), 'cnpjs', array_agg(distinct v.cnpj)) as o
           from vinc v group by v.cod_empresa having count(distinct v.cnpj) > 1),
  c2 as (select jsonb_build_object('cod_empresa', e.cod_empresa, 'empresa', (select n.empresa from nome n where n.cod_empresa = e.cod_empresa)) as o
           from empresas e where not exists (select 1 from vinc v where v.cod_empresa = e.cod_empresa)),
  c3 as (select jsonb_build_object('cod_empresa', u.cod_empresa, 'empresa', u.empresa, 'cod_unidade', u.cod_unidade, 'unidade', u.unidade, 'placas', u.placas) as o
           from public.fat_uso u where u.competencia = (select c from comp) and upper(coalesce(u.usada_para, '')) = 'OPERACIONAL' and coalesce(u.placas, 0) > 0
            and not exists (select 1 from public.fat_itens i where i.cod_empresa = u.cod_empresa and i.cod_unidade = u.cod_unidade and i.contrato is not null and i.status in ('ATIVO', 'SUSPENSO'))
            and not exists (select 1 from public.fat_unidade_contrato l where l.cod_empresa = u.cod_empresa and l.cod_unidade = u.cod_unidade)),
  c4 as (select jsonb_build_object('contrato', i.contrato, 'itens', count(*)) as o from public.fat_itens i where i.contrato is not null and not exists (select 1 from public.contratos k where k.numero = i.contrato) group by i.contrato),
  c5 as (select jsonb_build_object('contrato', k.numero, 'cnpj', k.cnpj) as o from public.contratos k
          where k.situacao = 'Ativo' and not exists (select 1 from public.contrato_servicos s where s.contrato = k.numero)
            and not exists (select 1 from public.fat_itens i where i.contrato = k.numero and i.status in ('ATIVO', 'SUSPENSO'))),
  c6 as (select jsonb_build_object('contrato', k.numero, 'cnpj', k.cnpj) as o from public.contratos k
          where k.situacao = 'Ativo' and (exists (select 1 from public.contrato_servicos s where s.contrato = k.numero) or exists (select 1 from public.fat_itens i where i.contrato = k.numero and i.status in ('ATIVO', 'SUSPENSO')))
            and not exists (select 1 from public.fat_itens i where i.contrato = k.numero and i.cod_unidade is not null) and not exists (select 1 from public.fat_unidade_contrato l where l.contrato = k.numero)),
  c7 as (select jsonb_build_object('contrato', s.contrato, 'servico', s.codigo_produto) as o from public.contrato_servicos s
          where not exists (select 1 from public.fat_itens i where i.contrato = s.contrato and i.codigo_produto = s.codigo_produto)),
  c8 as (select jsonb_build_object('cod_empresa', i.cod_empresa, 'cod_unidade', i.cod_unidade, 'unidade', max(i.unidade), 'contratos', array_agg(distinct i.contrato)) as o
           from public.fat_itens i where i.cod_unidade is not null and i.contrato is not null and not i.kit_contrato and i.status in ('ATIVO', 'SUSPENSO')
          group by i.cod_empresa, i.cod_unidade having count(distinct i.contrato) > 1),
  c9 as (select jsonb_build_object('cod_empresa', i.cod_empresa, 'no_cadastro', max(i.empresa), 'no_consolidado', max(n.empresa), 'itens', count(*)) as o
           from public.fat_itens i join nome n on n.cod_empresa = i.cod_empresa
          where i.empresa is not null and lower(trim(i.empresa)) <> lower(trim(n.empresa)) group by i.cod_empresa),
  c10 as (select jsonb_build_object('empresa', p.empresa, 'placas', count(*)) as o from public.fat_placas p
           where p.competencia = (select max(competencia) from public.fat_placas)
             and not exists (select 1 from public.fat_uso u where lower(trim(u.empresa)) = lower(trim(p.empresa))) group by p.empresa),
  c11 as (select jsonb_build_object('contrato', l.contrato, 'item', a.item_id, 'valor', a.valor) as o from public.fat_ajustes a join public.fat_linhas l on l.competencia = a.competencia and l.item_id = a.item_id where l.tipo_valor <> 'manual'),
  c12 as (select jsonb_build_object('numero_contrato', t.numero_contrato, 'titulos', count(*)) as o from public.titulos t
           where t.numero_contrato is not null and not exists (select 1 from public.contratos k where k.numero = t.numero_contrato) group by t.numero_contrato),
  c13 as (select jsonb_build_object('cnpj', c.cnpj, 'cliente', coalesce(c.nome_fantasia, c.razao_social)) as o from public.clientes c where not exists (select 1 from public.contratos k where k.cnpj = c.cnpj)),
  c14 as (select jsonb_build_object('contrato', v.contrato, 'servico', v.codigo_produto, 'motivo', v.motivo) as o from public.contrato_servico_validar v
          union all select jsonb_build_object('cliente', c.cnpj, 'motivo', c.validar_motivo) from public.clientes c where c.validar_motivo is not null),
  -- 0181: qualidade do cadastro (o que faz o cálculo errar se ficar em branco)
  q1 as (select jsonb_build_object('contrato', i.contrato, 'servico', i.codigo_produto, 'unidade', i.unidade, 'kit_valor', i.kit_valor, 'kit_qtd', i.kit_qtd) as o from public.fat_itens i
          where i.status = 'ATIVO' and i.modo = 'POR KIT' and (coalesce(i.kit_valor, 0) <= 0 or coalesce(i.kit_qtd, 0) <= 0)),
  q2 as (select jsonb_build_object('contrato', i.contrato, 'servico', i.codigo_produto, 'unidade', i.unidade) as o from public.fat_itens i where i.status = 'ATIVO' and i.modo = 'POR KIT' and not i.kit_contrato),
  q3 as (select jsonb_build_object('contrato', i.contrato, 'unidade', i.unidade, 'modo', i.modo) as o from public.fat_itens i
          where i.status = 'ATIVO' and i.codigo_produto is null and i.pontual_em is null and i.modo is distinct from 'SEM COBRANÇA'),
  q4 as (select jsonb_build_object('contrato', i.contrato, 'servico', i.codigo_produto, 'unidade', i.unidade, 'modo', i.modo) as o from public.fat_itens i
          where i.status = 'ATIVO' and i.pontual_em is null and i.contrato is not null
            and ((i.modo = 'VALOR FIXO' and coalesce(i.valor_fixo, 0) <= 0)
              or (i.modo = 'PLACA-FIXO' and coalesce(i.placa_fixo, 0) <= 0)
              or (i.modo = 'PLACA-FAIXA' and i.fx1_valor is null and coalesce(i.placa_fixo, 0) <= 0))),
  q5 as (select jsonb_build_object('contrato', k.numero, 'cliente', coalesce(c.nome_fantasia, c.razao_social), 'vigencia_inicial', k.vigencia_inicial, 'vigencia_final', k.vigencia_final) as o
           from public.contratos k left join public.clientes c on c.cnpj = k.cnpj where k.situacao in ('Ativo', 'Suspenso') and (k.vigencia_inicial is null or k.vigencia_final is null)),
  q6 as (select jsonb_build_object('contrato', k.numero, 'vigencia_inicial', k.vigencia_inicial, 'vigencia_final', k.vigencia_final) as o from public.contratos k
          where k.vigencia_inicial is not null and k.vigencia_final is not null and k.vigencia_final < k.vigencia_inicial),
  q7 as (select jsonb_build_object('contrato', k.numero, 'cliente', coalesce(c.nome_fantasia, c.razao_social)) as o from public.contratos k left join public.clientes c on c.cnpj = k.cnpj
          where k.situacao = 'Ativo' and not exists (select 1 from public.fat_contrato_projeto p where p.contrato = k.numero)
            and exists (select 1 from public.fat_itens i where i.contrato = k.numero and i.status = 'ATIVO')),
  q8 as (select jsonb_build_object('contrato', k.numero, 'cliente', coalesce(c.nome_fantasia, c.razao_social), 'dia_faturamento', k.dia_faturamento, 'tipo_faturamento', k.tipo_faturamento) as o
           from public.contratos k left join public.clientes c on c.cnpj = k.cnpj where k.situacao = 'Ativo' and (k.dia_faturamento is null or nullif(trim(coalesce(k.tipo_faturamento, '')), '') is null)),
  q9 as (select jsonb_build_object('contrato', a.contrato, 'cliente', a.cliente, 'meses_faturamento', a.meses_faturamento, 'valor_total', a.valor_total) as o from public.anuais_contratos a
          where a.situacao = 'Ativo' and (a.meses_faturamento is null or a.valor_total is null))
  select x.codigo, x.titulo, x.gravidade, x.qtd, x.exemplos from (
    select 'empresa_varios_cnpj' as codigo, 'Empresa do Opslog ligada a mais de um CNPJ (a empresa deve pertencer a um cliente só)' as titulo, 'erro' as gravidade, count(*)::int as qtd, coalesce(to_jsonb((array_agg(o))[1:15]), '[]'::jsonb) as exemplos from c1
    union all select 'item_contrato_inexistente', 'Itens do cadastro com número de contrato que não existe nos contratos', 'erro', count(*)::int, coalesce(to_jsonb((array_agg(o))[1:15]), '[]'::jsonb) from c4
    union all select 'empresa_sem_cliente', 'Empresa sem nenhum cliente (CNPJ) ligado por contrato, código do Omie ou CNPJ da empresa', 'alerta', count(*)::int, coalesce(to_jsonb((array_agg(o))[1:15]), '[]'::jsonb) from c2
    union all select 'unidade_sem_contrato', 'Unidades operacionais com placas no último consolidado e sem contrato', 'alerta', count(*)::int, coalesce(to_jsonb((array_agg(o))[1:15]), '[]'::jsonb) from c3
    union all select 'contrato_ativo_sem_servico', 'Contratos ativos sem nenhum serviço', 'alerta', count(*)::int, coalesce(to_jsonb((array_agg(o))[1:15]), '[]'::jsonb) from c5
    union all select 'nome_divergente', 'Empresa com nome diferente entre o cadastro dos itens e o consolidado (os nomes não devem ligar nada)', 'alerta', count(*)::int, coalesce(to_jsonb((array_agg(o))[1:15]), '[]'::jsonb) from c9
    union all select 'placas_sem_codigo', 'Empresas do relatório de placas que não aparecem no consolidado (só se ligam por nome)', 'alerta', count(*)::int, coalesce(to_jsonb((array_agg(o))[1:15]), '[]'::jsonb) from c10
    union all select 'titulo_sem_contrato', 'Títulos com número de contrato que não existe nos contratos', 'alerta', count(*)::int, coalesce(to_jsonb((array_agg(o))[1:15]), '[]'::jsonb) from c12
    union all select 'contrato_ativo_sem_unidade', 'Contratos ativos com serviço e sem nenhuma unidade vinculada', 'info', count(*)::int, coalesce(to_jsonb((array_agg(o))[1:15]), '[]'::jsonb) from c6
    union all select 'servico_so_no_modelo', 'Serviços do contrato que ainda não viraram itens nas unidades', 'info', count(*)::int, coalesce(to_jsonb((array_agg(o))[1:15]), '[]'::jsonb) from c7
    union all select 'unidade_varios_contratos', 'Unidades com itens em mais de um contrato (permitido)', 'info', count(*)::int, coalesce(to_jsonb((array_agg(o))[1:15]), '[]'::jsonb) from c8
    union all select 'ajuste_em_linha_calculada', 'Ajustes manuais guardados em linhas que hoje são calculadas (ignorados no cálculo)', 'info', count(*)::int, coalesce(to_jsonb((array_agg(o))[1:15]), '[]'::jsonb) from c11
    union all select 'cliente_sem_contrato', 'Clientes sem nenhum contrato', 'info', count(*)::int, coalesce(to_jsonb((array_agg(o))[1:15]), '[]'::jsonb) from c13
    union all select 'a_validar', 'Itens lançados por importação ainda para validar (serviços e clientes)', 'info', count(*)::int, coalesce(to_jsonb((array_agg(o))[1:15]), '[]'::jsonb) from c14
    union all select 'kit_sem_valor_ou_quantidade', 'Kits ativos sem valor ou sem quantidade (não cobram nada e não podem ser convertidos para kit do contrato)', 'erro', count(*)::int, coalesce(to_jsonb((array_agg(o))[1:15]), '[]'::jsonb) from q1
    union all select 'servico_sem_preco', 'Serviços ativos sem preço para o modo (valor fixo, placa fixa ou faixa sem valor)', 'erro', count(*)::int, coalesce(to_jsonb((array_agg(o))[1:15]), '[]'::jsonb) from q4
    union all select 'servico_sem_codigo', 'Serviços ativos sem código do serviço (SRV)', 'erro', count(*)::int, coalesce(to_jsonb((array_agg(o))[1:15]), '[]'::jsonb) from q3
    union all select 'vigencia_invertida', 'Contratos com a vigência final antes da vigência inicial', 'erro', count(*)::int, coalesce(to_jsonb((array_agg(o))[1:15]), '[]'::jsonb) from q6
    union all select 'contrato_sem_vigencia', 'Contratos ativos ou suspensos sem vigência inicial ou final', 'alerta', count(*)::int, coalesce(to_jsonb((array_agg(o))[1:15]), '[]'::jsonb) from q5
    union all select 'anual_incompleto', 'Contratos anuais ativos sem meses de faturamento ou sem valor da anuidade (o cálculo cai na soma dos serviços)', 'alerta', count(*)::int, coalesce(to_jsonb((array_agg(o))[1:15]), '[]'::jsonb) from q9
    union all select 'kit_por_unidade', 'Kits ainda cadastrados por unidade (o certo é kit do contrato)', 'alerta', count(*)::int, coalesce(to_jsonb((array_agg(o))[1:15]), '[]'::jsonb) from q2
    union all select 'contrato_sem_projeto', 'Contratos ativos com serviços e sem o tipo no Omie (projeto)', 'alerta', count(*)::int, coalesce(to_jsonb((array_agg(o))[1:15]), '[]'::jsonb) from q7
    union all select 'contrato_sem_faturamento', 'Contratos ativos sem dia ou tipo de faturamento', 'info', count(*)::int, coalesce(to_jsonb((array_agg(o))[1:15]), '[]'::jsonb) from q8) x
  order by case x.gravidade when 'erro' then 1 when 'alerta' then 2 else 3 end, x.codigo
$$;

grant execute on function public.fn_integridade_vinculos() to authenticated;
notify pgrst, 'reload schema';
select public.registrar_versao(181, 'qualidade_do_cadastro');

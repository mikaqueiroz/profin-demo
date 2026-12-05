-- ProFin — atualização 0196 (Serviços a completar: faixa 1 vazia numa unidade não é pendência quando as placas são somadas). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0196 — "Serviços a completar": faixa 1 vazia numa unidade não é pendência quando as placas são somadas.
-- Na regra de soma das placas do contrato, um item carrega o preço (faixas) e as outras unidades entram na soma sem faixa própria (é assim que o cálculo funciona).
-- A fila marcava "Faixa 1 sem preencher" quando QUALQUER unidade estava sem a faixa, mesmo com o serviço todo precificado (caso DISSOBEL 2019/00069: FX1 64 × R$ 614,40 e FX2 preenchidas).
-- Agora só pede quando nenhum item do serviço tem a faixa 1, ou quando a unidade paga a própria faixa ("por unidade") e a dela está vazia. Pode ser rodado de novo sem erro.

create or replace function public.fn_servicos_a_completar()
returns table (contrato text, codigo_produto text, produto text, modo text, origem text, problemas text[])
language sql stable as $$
  with it as (
    select i.contrato, i.codigo_produto, max(i.produto) as produto, (array_agg(i.modo order by i.id))[1] as modo,
           array_remove(array[
             case when bool_or(i.modo is null) then 'Modo de cobrança sem definir' end,
             -- na soma das placas só um item carrega o preço; as outras unidades entram sem faixa própria. Só falta preencher quando NENHUM item tem a faixa 1, ou quando a unidade paga a própria faixa e a dela está vazia
             case when bool_or(i.modo = 'PLACA-FAIXA')
                   and (not bool_or(i.modo = 'PLACA-FAIXA' and i.fx1_qtd is not null and i.fx1_valor is not null)
                        or bool_or(i.modo = 'PLACA-FAIXA' and coalesce(i.faixa_por_unidade, false) and (i.fx1_qtd is null or i.fx1_valor is null)))
                  then 'Faixa 1 sem preencher (até quantas placas e valor)' end,
             case when bool_or(i.modo = 'VALOR FIXO' and coalesce(i.valor_fixo, 0) <= 0) then 'Valor fixo sem preencher' end,
             case when bool_or(i.modo = 'PLACA-FIXO' and coalesce(i.placa_fixo, 0) <= 0) then 'Valor por placa sem preencher' end,
             case when bool_or(i.modo is distinct from 'SEM COBRANÇA' and i.inicio_cobranca is null and k.origem = 'profin') then 'Primeiro faturamento (início da cobrança) sem preencher' end], null) as p
      from public.fat_itens i join public.contratos k on k.numero = i.contrato and k.situacao = 'Ativo'
     where i.status in ('ATIVO', 'SUSPENSO') and i.pontual_em is null and not i.kit_contrato
     group by i.contrato, i.codigo_produto),
  kt as (
    select i.contrato, i.codigo_produto, max(i.produto) as produto, 'POR KIT'::text as modo,
           array_remove(array[case when bool_or((coalesce(i.kit_valor, 0) <= 0 and not i.kit_isento) or coalesce(i.kit_qtd, 0) <= 0) then 'Valor ou quantidade de kit sem preencher' end], null) as p
      from public.fat_itens i join public.contratos k on k.numero = i.contrato and k.situacao = 'Ativo'
     where i.status in ('ATIVO', 'SUSPENSO') and i.kit_contrato
     group by i.contrato, i.codigo_produto),
  md as (
    select t.contrato, t.codigo_produto, t.produto, t.modo,
           array_remove(array[
             case when t.modo is null then 'Modo de cobrança sem definir' end,
             case when t.modo = 'PLACA-FAIXA' and (t.fx1_qtd is null or t.fx1_valor is null) then 'Faixa 1 sem preencher (até quantas placas e valor)' end,
             case when t.modo = 'VALOR FIXO' and coalesce(t.valor_fixo, 0) <= 0 then 'Valor fixo sem preencher' end,
             case when t.modo = 'PLACA-FIXO' and coalesce(t.placa_fixo, 0) <= 0 then 'Valor por placa sem preencher' end,
             case when t.modo is distinct from 'SEM COBRANÇA' and t.inicio_cobranca is null and k.origem = 'profin' then 'Primeiro faturamento (início da cobrança) sem preencher' end], null) as p
      from public.contrato_servicos t join public.contratos k on k.numero = t.contrato and k.situacao = 'Ativo'
     where not exists (select 1 from public.fat_itens i where i.contrato = t.contrato and i.codigo_produto = t.codigo_produto and i.status in ('ATIVO', 'SUSPENSO'))),
  base as (
    select contrato, codigo_produto, produto, modo, 'cadastro'::text as origem, p from it
    union all select contrato, codigo_produto, produto, modo, 'cadastro', p from kt
    union all select contrato, codigo_produto, produto, modo, 'modelo', p from md),
  val as (select v.contrato, v.codigo_produto, v.motivo from public.contrato_servico_validar v join public.contratos k on k.numero = v.contrato and k.situacao = 'Ativo')
  select coalesce(b.contrato, v.contrato), coalesce(b.codigo_produto, v.codigo_produto), b.produto, b.modo, coalesce(b.origem, 'cadastro'),
         array_remove(coalesce(b.p, '{}'::text[]) || array[v.motivo], null)
    from base b full join val v on v.contrato = b.contrato and v.codigo_produto = b.codigo_produto
   where cardinality(array_remove(coalesce(b.p, '{}'::text[]) || array[v.motivo], null)) > 0
   order by 1, 2
$$;

grant execute on function public.fn_servicos_a_completar() to authenticated;
notify pgrst, 'reload schema';
select public.registrar_versao(196, 'servicos_a_completar_faixa_somada');

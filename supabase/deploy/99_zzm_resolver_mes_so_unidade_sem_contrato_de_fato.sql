-- ProFin — atualização 0165 (Resolver o mês: POC e unidade sem vínculo saem da fila; vínculo com contrato suspenso ou cancelado). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0165 — Resolver o mês: só pede contrato quando de fato falta contrato.
-- Unidade de POC e unidade já marcada como “sem vínculo” também não precisam de validação (como a de uso interno, 0164): a regra do faturamento (0089 e 0063) já as trata como sem pendência de vínculo.
-- A fila “Unidades e empresas novas” traz agora só a unidade SEM contrato (operacional e sem nenhum contrato ligado) e a ligada a um número de contrato que não existe no Omie.
-- Quem vincula pode escolher contrato ativo, suspenso ou cancelado: a função de vínculo já aceitava qualquer contrato do Omie; o que impedia era a lista do cartão (front). Pode ser rodado de novo sem erro.

create or replace function public.fn_fat_unidades_a_validar(p_competencia date)
returns table (cod_empresa int, cod_unidade int, empresa text, unidade text, usada_para text, placas int, nova boolean, empresa_nova boolean, situacao text, contratos text[], sugestao text, sugestao_motivo text)
language sql stable as $$
  select u.cod_empresa, u.cod_unidade, u.empresa, u.unidade, u.usada_para, u.placas, u.nova,
         (not exists (select 1 from public.fat_itens i where i.cod_empresa = u.cod_empresa) and not exists (select 1 from public.fat_empresa_omie o where o.cod_empresa = u.cod_empresa)) as empresa_nova,
         u.situacao, u.contratos, u.sugestao, u.sugestao_motivo
    from public.fn_fat_unidades_contrato(p_competencia) u
   where u.situacao in ('sem_contrato', 'inexistente')
     and not exists (select 1 from public.fat_unidades_dispensadas d where d.cod_empresa = u.cod_empresa and d.cod_unidade = u.cod_unidade)
   order by (coalesce(u.usada_para, '') = 'OPERACIONAL' and coalesce(u.placas, 0) > 0) desc, u.empresa, u.unidade
$$;

grant execute on function public.fn_fat_unidades_a_validar(date) to authenticated;
notify pgrst, 'reload schema';
select public.registrar_versao(165, 'resolver_mes_so_unidade_sem_contrato_de_fato');

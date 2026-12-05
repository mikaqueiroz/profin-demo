-- ProFin — atualização 0164 (Resolver o mês: unidade de uso interno sai da fila de unidades novas). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0164 — Resolver o mês: unidade de uso interno não precisa de vínculo (nem de contrato, nem de empresa) e sai da fila.
-- Unidade cujo uso no Opslog não é operacional nem POC (testes internos, apoio…) não é faturada: não há contrato para ligar, então não entra mais em “Unidades e empresas novas”.
-- Continuam na fila: sem contrato, sem vínculo confirmado, POC (para dispensar ou ligar) e a ligada a número de contrato que não existe no Omie. O resto da função não muda. Pode ser rodado de novo sem erro.

create or replace function public.fn_fat_unidades_a_validar(p_competencia date)
returns table (cod_empresa int, cod_unidade int, empresa text, unidade text, usada_para text, placas int, nova boolean, empresa_nova boolean, situacao text, contratos text[], sugestao text, sugestao_motivo text)
language sql stable as $$
  select u.cod_empresa, u.cod_unidade, u.empresa, u.unidade, u.usada_para, u.placas, u.nova,
         (not exists (select 1 from public.fat_itens i where i.cod_empresa = u.cod_empresa) and not exists (select 1 from public.fat_empresa_omie o where o.cod_empresa = u.cod_empresa)) as empresa_nova,
         u.situacao, u.contratos, u.sugestao, u.sugestao_motivo
    from public.fn_fat_unidades_contrato(p_competencia) u
   where u.situacao in ('sem_contrato', 'sem_vinculo', 'poc', 'inexistente')
     and not exists (select 1 from public.fat_unidades_dispensadas d where d.cod_empresa = u.cod_empresa and d.cod_unidade = u.cod_unidade)
   order by (coalesce(u.usada_para, '') = 'OPERACIONAL' and coalesce(u.placas, 0) > 0) desc, u.empresa, u.unidade
$$;

grant execute on function public.fn_fat_unidades_a_validar(date) to authenticated;
notify pgrst, 'reload schema';
select public.registrar_versao(164, 'resolver_mes_sem_unidade_de_uso_interno');

-- ProFin — o que da série 65 → 72 já está no banco. Rode e olhe a coluna situacao: FALTA = rode o script indicado (ou o pacote 68_a_72_juntos.sql).
select item, case when ok then 'OK' else 'FALTA' end as situacao, arquivo
  from (values
    ('coluna fat_itens.faixa_por_unidade', exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'fat_itens' and column_name = 'faixa_por_unidade'), '65 ou 68'),
    ('tabela fat_contrato_projeto (tipo do contrato)', to_regclass('public.fat_contrato_projeto') is not null, '67'),
    ('função fat_itens_excluir', to_regprocedure('public.fat_itens_excluir(jsonb)') is not null, '67'),
    ('função fat_servico_unidades_definir', to_regprocedure('public.fat_servico_unidades_definir(text,text,jsonb,text)') is not null, '66 e 68'),
    ('função fn_fat_conferencia_progresso', to_regprocedure('public.fn_fat_conferencia_progresso(date)') is not null, '69'),
    ('função fn_fat_painel', to_regprocedure('public.fn_fat_painel(date)') is not null, '70'),
    ('função fn_fat_vinculos', to_regprocedure('public.fn_fat_vinculos(date)') is not null, '70'),
    ('função fat_aplicar_concessao', to_regprocedure('public.fat_aplicar_concessao(bigint,text)') is not null, '70'),
    ('fn_fat_vinculos com as colunas do 71', coalesce(pg_get_function_result(to_regprocedure('public.fn_fat_vinculos(date)')) like '%lancado_sugerido%', false), '71'),
    ('função fat_aplicar_reajuste', to_regprocedure('public.fat_aplicar_reajuste(text,date,boolean)') is not null, '71'),
    ('função fat_marcar_lancados_automatico', to_regprocedure('public.fat_marcar_lancados_automatico(date)') is not null, '71'),
    ('função fat_vinculo_revisar', to_regprocedure('public.fat_vinculo_revisar(date,text,text,text,text)') is not null, '71'),
    ('tabela fat_reajustes_aplicados', to_regclass('public.fat_reajustes_aplicados') is not null, '71'),
    ('tabela fat_vinculo_revisoes', to_regclass('public.fat_vinculo_revisoes') is not null, '71'),
    ('coluna fat_itens.faixa1_por_placa (primeira faixa por placa)', exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'fat_itens' and column_name = 'faixa1_por_placa'), '72'),
    ('função fat_preco com 18 argumentos', exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'fat_preco' and p.pronargs = 18), '72')
  ) t (item, ok, arquivo)
 order by ok, arquivo, item;

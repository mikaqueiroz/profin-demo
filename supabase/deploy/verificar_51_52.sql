-- ProFin — confere se as atualizações 51 e 52 estão no banco e manda a API do Supabase recarregar o cache de funções.
-- Rode no SQL Editor. Todas as colunas devem vir preenchidas (nome da função/tabela); coluna vazia = aquela parte NÃO foi aplicada:
-- rode de novo, na ordem, 51_faturamento_multas_andamento.sql e 52_faturamento_base_mes_anterior.sql e leia o resultado até o fim.
select to_regprocedure('public.fat_mudancas_cadastro(date)') as fat_mudancas_cadastro,
       to_regprocedure('public.fat_andamento_definir(date,text,text,boolean,text)') as fat_andamento_definir,
       to_regclass('public.fat_andamento') as tabela_fat_andamento,
       (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'fat_uso' and column_name = 'multas_placas') as coluna_multas_placas,
       (select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'vw_fat_contratos' and column_name = 'conferido') as coluna_conferido_na_visao;

notify pgrst, 'reload schema';

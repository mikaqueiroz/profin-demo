-- ProFin — atualização 0155 (Novo projeto no Omie: Cartão de Crédito). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0155 — Novo projeto no Omie: Cartão de Crédito.
-- O tipo (projeto) do contrato aceita agora Constante, Variavel, Pre Nota, Validação, Projeto 30- e Cartão de Crédito. fat_projeto_valido é a lista usada pelo cadastro do contrato,
-- pela troca de tipo, pelo gatilho dos itens e pela importação. O cálculo do contrato Cartão de Crédito segue a regra geral (valor calculado pelos serviços); na conferência do
-- faturamento ele aparece na etapa “Sem projeto” enquanto não for definida uma etapa própria. Pode ser rodado de novo sem erro.

create or replace function public.fat_projeto_valido(p text) returns boolean language sql immutable as $$
  select p in ('Constante', 'Variavel', 'Pre Nota', 'Validação', 'Projeto 30-', 'Cartão de Crédito')
$$;

notify pgrst, 'reload schema';
select public.registrar_versao(155, 'projeto_cartao_de_credito');

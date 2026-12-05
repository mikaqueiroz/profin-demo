-- ProFin — atualização 0084 (contratos: linhas dos contratos e serviços no formato do modelo de importação do Omie). Para bancos que JÁ rodaram 0083. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0084 — Contratos: linhas para o Omie (planilha de importação Omie_Contratos v1.5.1 e, depois, a integração direta pela API).
-- fn_contratos_omie_linhas(contratos, situações): uma linha por contrato e serviço, com o que o ProFin sabe: dados do contrato (cliente, CNPJ, vigência, dia de faturamento, tipo de
-- faturamento, vendedor, projeto, observações) e os serviços com quantidade e valor mensal.
--   • serviço calculado: valor do último mês calculado (já com desconto e ajustes), quantidade 1;
--   • kits do contrato: uma linha por valor de kit (quantidade de kits × valor do kit; kits isentos ficam de fora, porque não são cobrados);
--   • serviço do modelo do contrato ainda sem unidades: valor fixo vem do modelo; os demais ficam sem valor (origem_valor = 'sem_valor') para o usuário completar;
--   • contrato sem nenhum serviço: uma linha só com o cabeçalho (codigo_produto nulo).
-- A implantação (cobrança única) não entra: o contrato do Omie é de cobrança recorrente.
-- Pode ser rodado de novo sem erro.

create or replace function public.fn_contratos_omie_linhas(p_numeros text[] default null, p_situacoes text[] default array['Ativo']) returns table (
  contrato text, cnpj text, cliente text, razao_social text, situacao text, vigencia_inicial date, vigencia_final date, dia_faturamento int, tipo_faturamento text, periodicidade_meses int,
  vendedor text, projeto_omie text, observacoes text, codigo_produto text, produto text, modo text, quantidade numeric, valor_unitario numeric, valor_total numeric, origem_valor text)
language sql stable as $$
  with comp as (select max(l.competencia) as c from public.fat_linhas l),
  alvo as (
    select k.* from public.contratos k
     where (p_numeros is null or k.numero = any (p_numeros)) and (p_situacoes is null or k.situacao = any (p_situacoes))),
  calc as (
    select l.contrato, l.codigo_produto, max(l.produto) as produto, max(l.modo) as modo, round(sum(l.valor_final) filter (where l.cobra), 2) as valor
      from public.vw_fat_linhas l
     where l.competencia = (select c from comp) and l.contrato in (select numero from alvo)
       and l.codigo_produto is distinct from 'IMPLANTACAO' and l.modo is distinct from 'POR KIT'
     group by l.contrato, l.codigo_produto),
  kits as (
    select i.contrato, i.codigo_produto, max(i.produto) as produto, i.kit_valor, sum(i.kit_qtd) as qtd
      from public.fat_itens i
     where i.kit_contrato and i.status = 'ATIVO' and not i.kit_isento and i.contrato in (select numero from alvo)
     group by i.contrato, i.codigo_produto, i.kit_valor),
  modelo as (
    select t.contrato, t.codigo_produto, t.produto, t.modo, case when t.modo = 'VALOR FIXO' then t.valor_fixo end as valor
      from public.contrato_servicos t
     where t.contrato in (select numero from alvo)
       and not exists (select 1 from public.fat_itens i where i.contrato = t.contrato and i.codigo_produto = t.codigo_produto and i.status in ('ATIVO', 'SUSPENSO') and i.pontual_em is null)),
  srv as (
    select c.contrato, c.codigo_produto, c.produto, c.modo, 1::numeric as qtd, c.valor as unit, 'calculado'::text as origem from calc c where c.valor is not null
    union all select k.contrato, k.codigo_produto, k.produto, 'POR KIT', k.qtd, k.kit_valor, 'kit' from kits k
    union all select m.contrato, m.codigo_produto, m.produto, m.modo, 1::numeric, m.valor, case when m.valor is null then 'sem_valor' else 'modelo' end from modelo m)
  select a.numero, a.cnpj, coalesce(cl.nome_fantasia, cl.razao_social), cl.razao_social, a.situacao, a.vigencia_inicial, a.vigencia_final, a.dia_faturamento, a.tipo_faturamento, a.periodicidade_meses,
         a.vendedor, pj.projeto_omie, a.observacoes, s.codigo_produto, s.produto, s.modo, s.qtd, s.unit, round(coalesce(s.qtd * s.unit, 0), 2), s.origem
    from alvo a
    join public.clientes cl on cl.cnpj = a.cnpj
    left join public.fat_contrato_projeto pj on pj.contrato = a.numero
    left join srv s on s.contrato = a.numero
   order by a.numero, s.codigo_produto, s.unit, s.qtd, s.origem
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
do $$ begin revoke execute on function public.fat_itens_projeto_contrato_trg() from authenticated; exception when undefined_function then null; end $$;
revoke execute on function public.casos_titulos_trg() from authenticated;
revoke execute on function public._contrato_servico_gravar(text, jsonb, numeric, date, date) from authenticated;
revoke execute on function public._contrato_implantacao_sync(text) from authenticated;

revoke execute on function public.contratos_situacao_trg() from authenticated;

revoke execute on function public._contrato_servico_gravar(text, jsonb, numeric, date, date) from authenticated;
revoke execute on function public._contrato_implantacao_sync(text) from authenticated;
revoke execute on function public.contratos_situacao_trg() from authenticated;

notify pgrst, 'reload schema';

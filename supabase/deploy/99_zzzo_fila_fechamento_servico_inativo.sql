-- ProFin — atualização 0193 (fila do fechamento: serviço inativo em todas as unidades). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0193 — Fila do fechamento: serviço inativo em todas as unidades do contrato.
-- Acrescenta a fn_fat_fila_fechamento (0192) a checagem "contrato com serviço que ficou inativo em todas as unidades" (o caso do SRV00008 do 2021/00037):
-- quem fecha o mês vê e decide se é para ativar (botão "Ativar nas unidades") ou se o serviço realmente saiu. Pode ser rodado de novo sem erro.

create or replace function public.fn_fat_fila_fechamento(p_competencia date) returns table (chave text, qtd int, detalhe text)
language sql stable as $$
  with comp as (select date_trunc('month', p_competencia)::date as c)
  select 'movimentacao'::text, count(distinct m.contrato)::int, 'contrato(s) com movimentação (unidade ou serviço mudou) ainda não revisada'::text
    from public.vw_contrato_movimentacoes_pendentes m
  union all
  select 'semitens', count(distinct t.contrato)::int, 'contrato(s) com serviço cadastrado que ainda não tem itens nas unidades vinculadas'
    from public.contrato_servicos t
   where t.codigo_produto <> 'IMPLANTACAO'
     and exists (select 1 from public.fat_linhas l where l.competencia = (select c from comp) and l.contrato = t.contrato)
     and exists (select 1 from public.fat_itens i where i.contrato = t.contrato and i.cod_unidade is not null and i.status in ('ATIVO', 'SUSPENSO') and not i.kit_contrato)
     and not exists (select 1 from public.fat_itens i where i.contrato = t.contrato and i.codigo_produto = t.codigo_produto and i.status in ('ATIVO', 'SUSPENSO'))
  union all
  select 'servico_inativo', count(distinct i.contrato)::int, 'contrato(s) com serviço inativo em todas as unidades (conferir se é para ficar assim ou se é para ativar)'
    from public.fat_itens i
   where i.contrato is not null and i.codigo_produto is not null and i.status = 'INATIVO' and i.cod_unidade is not null and not i.kit_contrato and i.pontual_em is null
     and exists (select 1 from public.fat_linhas l where l.competencia = (select c from comp) and l.contrato = i.contrato)
     and not exists (select 1 from public.fat_itens a where a.contrato = i.contrato and a.codigo_produto = i.codigo_produto and a.status in ('ATIVO', 'SUSPENSO'))
     and not exists (select 1 from public.contrato_servico_cancelamentos c where c.contrato = i.contrato and c.codigo_produto = i.codigo_produto and c.reativado_em is null)   -- cancelado de propósito não conta
  union all
  select 'recalculo', count(*)::int, coalesce(string_agg(distinct r.motivo, ' · '), 'nenhum')
    from public.fat_recalculo_pendente r
$$;

grant execute on function public.fn_fat_fila_fechamento(date) to authenticated;
notify pgrst, 'reload schema';
select public.registrar_versao(193, 'fila_fechamento_servico_inativo');

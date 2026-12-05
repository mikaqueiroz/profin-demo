-- ProFin — atualização 0080 (faturamento: avaliar e normalizar o modo de cobrança pelos valores cadastrados). Para bancos que JÁ rodaram 0079. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0080 — Faturamento: avaliar e normalizar o MODO de cobrança pelos valores cadastrados.
-- Regra: o modo segue o que o item tem de preço.
--   • tem FAIXAS (FX1…FX5)                  → PLACA-FAIXA        (aplicar)
--   • só valor por placa (placa_fixo)       → PLACA-FIXO         (aplicar)
--   • só valor fixo (valor_fixo)            → VALOR FIXO         (REVISAR: não se aplica sozinho; serviços como multas e valores únicos por contrato podem não ser “fixos”)
--   • mais de um tipo de preço no item      → CONFLITO           (revisar à mão)
-- Fora da regra: itens POR KIT, COLABORADOR e SEM COBRANÇA, kits do contrato, itens com kit_valor e itens sem nenhum preço; só ATIVO e SUSPENSO.
-- Avaliado com o cadastro e o consolidado de novembro/26: 21 contratos mudam de valor, 20 ficam mais perto do valor do Omie e nenhum se afasta; os que batem com o Omie sobem de 247 para 257.
--   fat_modos_avaliar(contrato)    lista o que mudaria (item, modo atual, modo proposto, categoria aplicar | revisar | conflito), sem alterar nada.
--   fat_modos_normalizar(contrato) aplica só a categoria “aplicar” (registra no histórico do contratado; a reimportação da BASE não desfaz).
-- Pode ser rodado de novo sem erro.

create or replace function public.fat_modos_avaliar(p_contrato text default null) returns table (
  item_id bigint, contrato text, empresa text, unidade text, codigo_produto text, produto text, modo_atual text, modo_proposto text, categoria text, motivo text)
language sql stable as $$
  with c as (
    select i.id, i.contrato, i.empresa, i.unidade, i.codigo_produto, i.produto, i.modo,
           (i.fx1_valor is not null or i.fx2_valor is not null or i.fx3_valor is not null or i.fx4_valor is not null or i.fx5_valor is not null) as faixa,
           coalesce(i.placa_fixo, 0) > 0 as placa, coalesce(i.valor_fixo, 0) > 0 as fixo
      from public.fat_itens i
     where i.status in ('ATIVO', 'SUSPENSO') and not i.kit_contrato and coalesce(i.kit_valor, 0) = 0 and coalesce(i.modo, '') not in ('POR KIT', 'COLABORADOR', 'SEM COBRANÇA')
       and (p_contrato is null or i.contrato = p_contrato)),
  n as (select c.*, (c.faixa::int + c.placa::int + c.fixo::int) as tipos,
               case when c.faixa then 'PLACA-FAIXA' when c.placa then 'PLACA-FIXO' when c.fixo then 'VALOR FIXO' end as novo from c)
  select n.id, n.contrato, n.empresa, n.unidade, n.codigo_produto, n.produto, n.modo,
         case when n.tipos = 1 then n.novo end,
         case when n.tipos > 1 then 'conflito' when n.novo = 'VALOR FIXO' then 'revisar' else 'aplicar' end,
         case when n.tipos > 1 then 'Mais de um tipo de preço no item (' || concat_ws(' + ', case when n.faixa then 'faixas' end, case when n.placa then 'valor por placa' end, case when n.fixo then 'valor fixo' end) || '): definir à mão'
              when n.novo = 'PLACA-FAIXA' then 'Tem faixas de cobrança preenchidas'
              when n.novo = 'PLACA-FIXO' then 'Só tem valor por placa'
              else 'Só tem valor fixo: confirmar se é mesmo valor fixo (multas e valores por quantidade não são)' end
    from n
   where n.tipos > 0 and (n.tipos > 1 or n.novo is distinct from n.modo)
   order by n.contrato nulls last, n.id
$$;

create or replace function public.fat_modos_normalizar(p_contrato text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_n int; v_faixa int; v_placa int;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para corrigir o cadastro do faturamento.' using errcode = '42501'; end if;
  with a as (select m.item_id, m.modo_proposto from public.fat_modos_avaliar(p_contrato) m where m.categoria = 'aplicar'),
  u as (update public.fat_itens i set modo = a.modo_proposto, editado_em = now(), editado_por = auth.uid() from a where a.item_id = i.id returning a.modo_proposto)
  select count(*), count(*) filter (where modo_proposto = 'PLACA-FAIXA'), count(*) filter (where modo_proposto = 'PLACA-FIXO') into v_n, v_faixa, v_placa from u;
  return jsonb_build_object('itens', v_n, 'para_faixa', v_faixa, 'para_placa_fixo', v_placa);
end $$;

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

notify pgrst, 'reload schema';

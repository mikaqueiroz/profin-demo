-- ProFin — atualização 0076 (faturamento: a alteração em massa do serviço PLACA-FIXO grava o preço em todas as unidades). Para bancos que JÁ rodaram 0075. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0076 — Faturamento: a alteração em massa do serviço PLACA-FIXO não apaga mais o preço das outras unidades.
-- Sintoma: ao aplicar R$ 7,40 por placa em todos os 9 itens do serviço, o preço ficava só em um item e saía dos outros 8.
-- Causa: a decisão de “deixar o preço em um item só” olhava o modo de TODOS os itens do serviço; bastava um item como PLACA-FAIXA (mesmo sem faixas) para
--        valer a regra da soma de placas da faixa e limpar o preço dos demais, embora o serviço fosse PLACA-FIXO.
-- Agora a decisão segue o modo do serviço (o novo modo, se a alteração o troca, ou o do primeiro item): só a faixa deixa o preço em um item; PLACA-FIXO e os demais modos
-- gravam o preço em todas as unidades.
-- Pode ser rodado de novo sem erro.

create or replace function public.fat_atualizar_servico_contrato(p_contrato text, p_codigo_produto text, p_campos jsonb, p_soma_placas boolean default null, p_status text[] default array['ATIVO']) returns int
language plpgsql security definer set search_path = public as $$
declare
  v_precos text[] := array['valor_fixo', 'placa_fixo', 'kit_valor', 'kit_qtd', 'fx1_qtd', 'fx1_valor', 'fx2_qtd', 'fx2_valor', 'fx3_qtd', 'fx3_valor', 'fx4_qtd', 'fx4_valor', 'fx5_qtd', 'fx5_valor'];
  v_ids bigint[]; v_modo text; v_ref bigint; v_preco jsonb; v_outros jsonb; v_limpos jsonb; v_soma boolean; v_id bigint; v_n int := 0;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para corrigir o cadastro do faturamento.' using errcode = '42501'; end if;
  select array_agg(i.id order by i.id) into v_ids from public.fat_itens i
   where i.contrato = p_contrato and i.codigo_produto is not distinct from p_codigo_produto and (p_status is null or i.status = any (p_status));
  if v_ids is null then raise exception 'Nenhum item do contrato % e serviço % com esse status.', p_contrato, coalesce(p_codigo_produto, '(sem código)'); end if;
  p_campos := coalesce(p_campos, '{}'::jsonb);
  select coalesce(jsonb_object_agg(t.k, t.v), '{}'::jsonb) into v_preco from jsonb_each(p_campos) t(k, v) where t.k = any (v_precos);
  v_outros := p_campos - v_precos;
  -- a decisão de deixar o preço em UM item só (soma de placas) segue o modo do serviço: o novo, se a alteração troca o modo, ou o do primeiro item.
  -- Só a faixa soma por padrão; PLACA-FIXO e os demais modos gravam o preço em todas as unidades (um item PLACA-FAIXA perdido no meio do serviço não muda isso).
  v_modo := coalesce(nullif(p_campos ->> 'modo', ''), (select modo from public.fat_itens where id = v_ids[1]));
  v_soma := coalesce(p_soma_placas,
    case when v_modo = 'PLACA-FAIXA' then (select coalesce(bool_or(soma_grupo or (modo = 'PLACA-FAIXA' and not faixa_por_unidade)), false) from public.fat_itens where id = any (v_ids))
         when v_modo = 'PLACA-FIXO' then false
         else (select coalesce(bool_or(soma_grupo), false) from public.fat_itens where id = any (v_ids)) end);
  if p_soma_placas is null and p_campos ? 'faixa_por_unidade' then   -- exceção ligada: cada unidade com o seu preço; desligada (regra): o preço fica num item só
    v_soma := not coalesce((p_campos ->> 'faixa_por_unidade')::boolean, false) and coalesce(nullif(p_campos ->> 'modo', ''), (select modo from public.fat_itens where id = v_ids[1])) = 'PLACA-FAIXA';
  end if;
  if p_soma_placas is not null then v_outros := v_outros || jsonb_build_object('soma_grupo', p_soma_placas); end if;
  select id into v_ref from public.fat_itens where id = any (v_ids)
   order by (fx1_valor is null and valor_fixo is null and placa_fixo is null and kit_valor is null), id limit 1;
  select coalesce(jsonb_object_agg(k, 'null'::jsonb), '{}'::jsonb) into v_limpos from jsonb_object_keys(v_preco) k;
  foreach v_id in array v_ids loop
    perform public.fat_atualizar_item(v_id, v_outros || case when v_preco = '{}'::jsonb then '{}'::jsonb when v_soma and v_id <> v_ref then v_limpos else v_preco end);
    v_n := v_n + 1;
  end loop;
  return v_n;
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

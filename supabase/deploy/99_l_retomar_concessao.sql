-- ProFin — atualização 0110 (concessões: retomar a concessão que acabou). Para bancos que JÁ rodaram 0109. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0110 — Concessões: retomar a concessão que acabou.
-- fat_retomar_concessao(concessão, mês, meses) prolonga a concessão (aprovada ou finalizada) para cobrir o mês informado e mais (meses − 1) meses a partir dele: a quantidade de parcelas
-- passa a ir do início da concessão até o último mês retomado (máximo de 36). O desconto nos itens é aplicado em seguida por fat_aplicar_concessao (escolhendo os módulos).
-- Só quem aprova no nível Financeiro (o administrador conta) pode retomar. Fica registrado na observação da concessão e na auditoria. Devolve a nova quantidade de parcelas.
-- Pode ser rodado de novo sem erro (retomar de novo o mesmo mês não muda nada).

create or replace function public.fat_retomar_concessao(p_concessao_id bigint, p_competencia date, p_meses int default 1) returns int
language plpgsql security definer set search_path = public as $$
declare x public.concessoes; v_comp date := date_trunc('month', p_competencia)::date; v_fim date; v_qtd int; v_nome text;
begin
  if not public.has_aprovador('financeiro') then raise exception 'Só quem aprova no nível Financeiro (ou o administrador) retoma uma concessão.' using errcode = '42501'; end if;
  if coalesce(p_meses, 0) < 1 or p_meses > 36 then raise exception 'Informe de 1 a 36 meses para retomar.'; end if;
  select * into x from public.concessoes where id = p_concessao_id for update;
  if not found then raise exception 'Concessão não encontrada.'; end if;
  if x.situacao not in ('aprovada', 'finalizada') then raise exception 'Só concessão aprovada ou finalizada pode ser retomada (situação: %).', x.situacao; end if;
  v_fim := (v_comp + make_interval(months => p_meses - 1))::date;
  v_qtd := ((extract(year from v_fim) - extract(year from x.mes_inicio)) * 12 + extract(month from v_fim) - extract(month from x.mes_inicio))::int + 1;
  if v_qtd > 36 then raise exception 'A concessão passaria de 36 parcelas (%).', v_qtd; end if;
  if v_qtd <= x.qtd_parcelas then return x.qtd_parcelas; end if;   -- já cobre o período
  select coalesce(nome, email) into v_nome from public.profiles where id = auth.uid();
  update public.concessoes set qtd_parcelas = v_qtd,
         observacao = trim(both E'\n' from coalesce(observacao, '') || E'\n' || 'Retomada em ' || to_char(public.hoje(), 'DD/MM/YYYY') || ' por ' || coalesce(v_nome, 'sistema') || ': de ' || x.qtd_parcelas || ' para ' || v_qtd || ' parcelas (até ' || to_char(x.mes_inicio + make_interval(months => v_qtd - 1), 'MM/YYYY') || ').')
   where id = p_concessao_id;
  return v_qtd;
end $$;

notify pgrst, 'reload schema';

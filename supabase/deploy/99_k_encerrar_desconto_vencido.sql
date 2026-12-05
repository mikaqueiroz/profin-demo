-- ProFin — atualização 0109 (descontos: encerrar o desconto que ficou nos itens depois que a concessão acabou). Para bancos que JÁ rodaram 0108. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0109 — Descontos: encerrar o desconto que ficou nos itens depois de a concessão acabar.
-- Quando a concessão (ex.: 50% em 3 parcelas, ago a out) termina mas o desconto continua gravado nos itens sem data final (ou com data depois do fim), o mês seguinte sai com o desconto
-- sem concessão (“Desconto sem concessão”). fat_encerrar_desconto(contrato, mês) resolve: nos itens ativos que ainda têm desconto no mês,
--   • se existe concessão aprovada/finalizada do contrato com o mesmo percentual que já terminou antes do mês → o desconto passa a terminar no último mês dela (os meses anteriores não mudam);
--   • sem essa concessão → o desconto é retirado do item (valor cheio).
-- Itens cobertos por uma concessão em vigor no mês não são mexidos. Devolve a quantidade de itens ajustados. Pode ser rodado de novo sem erro.

create or replace function public.fat_encerrar_desconto(p_contrato text, p_competencia date) returns int
language plpgsql security definer set search_path = public as $$
declare v_comp date := date_trunc('month', p_competencia)::date; r record; v_fim date; v_n int := 0;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para corrigir o cadastro do faturamento.' using errcode = '42501'; end if;
  if public.fat_concessao_em_vigor(v_comp, p_contrato) then raise exception 'O contrato tem concessão em vigor neste mês: o desconto vale. Use “Aplicar no cálculo” para escolher os módulos.'; end if;
  for r in select i.id, i.desconto_pct from public.fat_itens i
            where i.contrato = p_contrato and i.status = 'ATIVO' and i.desconto_pct is not null and (i.desconto_fim is null or i.desconto_fim >= v_comp) and coalesce(date_trunc('month', i.desconto_inicio)::date, v_comp) <= v_comp
            order by i.id loop
    select max(x.mes_fim) into v_fim from public.vw_concessoes x
     where x.situacao in ('aprovada', 'finalizada') and x.mes_fim < v_comp and abs(least(x.pct, 1) - r.desconto_pct) < 0.0005
       and (x.contrato = p_contrato or (x.contrato is null and x.cnpj = (select cnpj from public.contratos where numero = p_contrato)));
    if v_fim is not null then
      perform public.fat_atualizar_item(r.id, jsonb_build_object('desconto_fim', v_fim));
    else
      perform public.fat_atualizar_item(r.id, jsonb_build_object('desconto_pct', null, 'desconto_inicio', null, 'desconto_fim', null));
    end if;
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- Há concessão aprovada/finalizada do contrato em vigor no mês (por contrato, ou por CNPJ quando o contrato é o único ativo do cliente)?
create or replace function public.fat_concessao_em_vigor(p_competencia date, p_contrato text) returns boolean
language sql stable as $$
  with c as (select date_trunc('month', p_competencia)::date as comp), k as (select cnpj from public.contratos where numero = p_contrato)
  select exists (select 1 from public.vw_concessoes x, c, k
                  where x.situacao in ('aprovada', 'finalizada') and x.mes_inicio <= c.comp and x.mes_fim >= c.comp
                    and (x.contrato = p_contrato or (x.contrato is null and x.cnpj = k.cnpj
                         and (select count(distinct i.contrato) from public.fat_itens i join public.contratos c2 on c2.numero = i.contrato where c2.cnpj = k.cnpj and i.status = 'ATIVO') = 1)))
$$;

notify pgrst, 'reload schema';

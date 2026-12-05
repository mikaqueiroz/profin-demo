-- ProFin — atualização 0021 (sinal por cor nas notas vencidas e perdas em massa a partir da PDD). Para bancos que JÁ rodaram 0020. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0021 — (1) Sinalização das notas vencidas por cor e (2) encaminhamento de perdas em massa a partir da PDD.
--
-- 1) Notas fiscais: cada nota vencida ganha um "sinal":
--      assessoria → está com a assessoria de cobrança (vence qualquer outro)
--      cartorio   → enviada a cartório e ainda SEM protesto (aguardando) ou com protesto sustado
--      atencao    → vencida há N dias ou mais (parâmetro nota_alerta_cartorio_dias, padrão 15) e ainda NÃO encaminhada a cartório
--      (nulo)     → demais; título protestado segue a cobrança pela régua, sem sinal de cartório; recuperação judicial não vai a cartório
-- 2) Perdas em massa: toda perda lançada esteve antes na PDD. A função lancar_perdas_pdd recebe as notas escolhidas na lista da PDD e
--    lança como perda (lançamento manual, mês da baixa à escolha), abatendo a PDD daquele mês. Só aceita nota que já entrou na PDD
--    (completou os dias do marco) e que ainda não é perda; o que não servir volta na resposta, com o motivo.

insert into public.parametros (chave, valor, descricao, grupo, vigente_desde) values
  ('nota_alerta_cartorio_dias', 15, 'Notas fiscais: a partir de quantos dias de vencida a nota é sinalizada se ainda não foi encaminhada a cartório', 'regua', date '2000-01-01')
on conflict do nothing;

create or replace view public.vw_notas_vencidas with (security_invoker = true) as
select v.*,
       case when v.enviado_assessoria                                                            then 'assessoria'
            when v.em_cartorio and v.protestado_sustado is distinct from 'protestado'            then 'cartorio'
            when v.em_cartorio or v.recuperacao_judicial                                         then null
            when v.dias_vencidos >= public.param('nota_alerta_cartorio_dias')                    then 'atencao'
       end as sinal
  from public.vw_carteira_vencidos v;

-- Títulos que já estão na PDD (completaram os dias do marco) e ainda não foram lançados como perda: a fila do encaminhamento.
create or replace view public.vw_pdd_a_encaminhar with (security_invoker = true) as
select t.nota_fiscal, t.cnpj, t.cliente, t.numero_contrato, t.vencimento, t.cruza, t.dias_hoje,
       t.valor_a_receber, t.base, t.situacao_pdd, t.recuperacao_judicial, t.em_cartorio,
       coalesce(ct.protestado_sustado, '') = 'protestado' as protestado,
       coalesce(ct.enviado_assessoria, false)             as enviado_assessoria
  from public.vw_pdd_titulos t
  left join public.cartorio ct on ct.nota_fiscal = t.nota_fiscal
 where t.situacao_pdd in ('aberto', 'parcial')
   and t.cruza <= public.hoje()
   and t.nota_fiscal is not null
   and t.valor_a_receber > 0;

create or replace function public.lancar_perdas_pdd(p_notas text[], p_mes date default public.hoje(), p_descricao text default null)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_mes   date := date_trunc('month', p_mes)::date;
  v_min   date := (to_date(public.param('pdd_saldo_mes')::int::text || '01', 'YYYYMMDD') + interval '1 month')::date;
  v_desc  text := coalesce(nullif(trim(p_descricao), ''), 'Encaminhada em massa da PDD');
  v_ok    int := 0; v_valor numeric := 0; v_ign jsonb := '[]'::jsonb;
  r record;
begin
  if not public.has_role('admin', 'analista') then
    raise exception 'Sem permissão para lançar perdas.' using errcode = '42501';
  end if;
  if v_mes < v_min or v_mes > date_trunc('month', public.hoje())::date then
    raise exception 'O mês da baixa deve ficar entre % e o mês atual.', to_char(v_min, 'MM/YYYY');
  end if;
  if coalesce(array_length(p_notas, 1), 0) = 0 then
    raise exception 'Escolha ao menos uma nota.';
  end if;

  for r in
    select n.nota_fiscal,
           f.cliente, f.valor_a_receber,
           (f.nota_fiscal is not null) as na_fila,
           exists (select 1 from public.vw_perdas p where p.nota_fiscal = n.nota_fiscal) as ja_perda
      from (select x as nota_fiscal, min(o) as ord from unnest(p_notas) with ordinality as u(x, o) group by x) n
      left join (select a.nota_fiscal, max(a.cliente) as cliente, sum(a.valor_a_receber) as valor_a_receber
                   from public.vw_pdd_a_encaminhar a group by a.nota_fiscal) f on f.nota_fiscal = n.nota_fiscal
     order by n.ord
  loop
    if r.ja_perda then
      v_ign := v_ign || jsonb_build_object('nota_fiscal', r.nota_fiscal, 'motivo', 'já lançada como perda');
    elsif not r.na_fila then
      v_ign := v_ign || jsonb_build_object('nota_fiscal', r.nota_fiscal, 'motivo', 'não está na PDD (ainda não completou os dias do marco ou já foi paga)');
    else
      insert into public.perdas_manuais (mes_baixa, valor, descricao, nota_fiscal, cliente)
      values (v_mes, r.valor_a_receber, v_desc, r.nota_fiscal, r.cliente);
      v_ok := v_ok + 1; v_valor := v_valor + r.valor_a_receber;
    end if;
  end loop;

  return jsonb_build_object('lancadas', v_ok, 'valor', v_valor, 'mes', v_mes, 'ignoradas', v_ign);
end $$;

revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;

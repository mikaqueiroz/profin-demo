-- ProFin — atualização 0039 (promessa com valor original ou atualizado; recebimentos de juros e multa do mês). Para bancos que JÁ rodaram 0038. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0039 — (1) Promessa de pagamento: escolher entre o valor ORIGINAL e o valor ATUALIZADO; (2) recebimentos de juros e multa do mês.
-- 1) interacoes_cobranca.promessa_base ('original' | 'atualizado' | 'outro') registra em que base o cliente prometeu pagar;
--    registrar_contato ganha o parâmetro p_promessa_base (a assinatura antiga é removida para não haver duas versões).
-- 2) fn_juros_multa_mes(competência): o que foi recebido de juros e multa no mês (mesma conta do Fechamento mensal), quanto o sistema
--    calcularia como devido pelos títulos pagos em atraso (multa + juros ao dia, parâmetros multa_pct e juros_dia_pct), a diferença
--    não cobrada, o comparativo com o mês anterior, a série dos últimos 6 meses e os maiores clientes do mês.
-- Pode ser rodado de novo sem erro.

alter table public.interacoes_cobranca add column if not exists promessa_base text;
alter table public.interacoes_cobranca drop constraint if exists interacoes_promessa_base_check;
alter table public.interacoes_cobranca add constraint interacoes_promessa_base_check check (promessa_base is null or promessa_base in ('original', 'atualizado', 'outro'));

drop function if exists public.registrar_contato(text, text, text, text, text, date, date, numeric, text);
create or replace function public.registrar_contato(
  p_cnpj            text,
  p_canal           text,
  p_retorno         text,
  p_motivo          text    default null,
  p_observacao      text    default null,
  p_proximo_contato date    default null,
  p_promessa_data   date    default null,
  p_promessa_valor  numeric default null,
  p_status          text    default null,
  p_promessa_base   text    default null
) returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v_id     bigint;
  v_status text;
  v_atual  text;
begin
  if not public.has_role('admin', 'analista', 'cx') then
    raise exception 'Sem permissão para registrar contatos.' using errcode = '42501';
  end if;
  if p_promessa_base is not null and p_promessa_base not in ('original', 'atualizado', 'outro') then
    raise exception 'Base da promessa inválida: use original, atualizado ou outro.';
  end if;

  select status into v_atual from public.cobranca_casos where cnpj = p_cnpj;

  v_status := coalesce(
    p_status,
    case when p_retorno = 'promessa' or p_promessa_data is not null then 'promessa'
         when v_atual in ('negociacao', 'acordo') then v_atual
         else 'em_contato' end);

  if v_status = 'promessa' and p_promessa_data is null then
    raise exception 'Informe a data da promessa de pagamento.';
  end if;

  insert into public.interacoes_cobranca
    (cnpj, canal, retorno, motivo, proximo_contato, promessa_data, promessa_valor, promessa_base, responsavel, observacao)
  values (p_cnpj, p_canal, p_retorno, p_motivo, p_proximo_contato, p_promessa_data, p_promessa_valor,
          case when p_promessa_data is not null or p_promessa_valor is not null then p_promessa_base end, auth.uid(), p_observacao)
  returning id into v_id;

  insert into public.cobranca_casos (cnpj, status, responsavel, proximo_contato, promessa_data, promessa_valor, motivo)
  values (p_cnpj, v_status, auth.uid(), p_proximo_contato,
          case when v_status = 'promessa' then p_promessa_data end,
          case when v_status = 'promessa' then p_promessa_valor end,
          p_motivo)
  on conflict (cnpj) do update set
    status          = excluded.status,
    responsavel     = coalesce(public.cobranca_casos.responsavel, excluded.responsavel),
    proximo_contato = excluded.proximo_contato,
    promessa_data   = excluded.promessa_data,
    promessa_valor  = excluded.promessa_valor,
    motivo          = coalesce(excluded.motivo, public.cobranca_casos.motivo);

  return v_id;
end $$;

-- Recebimentos de juros e multa do mês.
-- "Recebido" = soma de juros/multa dos títulos RECEBIDOS no mês (último recebimento), igual à linha do Fechamento mensal.
-- "Devido" = o que o sistema cobraria dos títulos pagos em atraso no mês: multa + juros ao dia × dias entre o vencimento e o recebimento.
create or replace function public.fn_juros_multa_mes(p_competencia date default public.hoje())
returns jsonb
language sql stable as $$
  with p as (select date_trunc('month', p_competencia)::date as m),
  cfg as (select multa_pct, juros_dia_pct from public.vw_cfg),
  rec as (
    select date_trunc('month', t.ultimo_recebimento)::date as m,
           t.cnpj,
           coalesce(c.nome_fantasia, c.razao_social, t.cnpj) as cliente,
           coalesce(t.juros_multa, 0) as recebido,
           (t.ultimo_recebimento > t.vencimento) as atraso,
           case when t.ultimo_recebimento > t.vencimento
                then round(t.valor_conta * cfg.multa_pct, 2) + round(t.valor_conta * cfg.juros_dia_pct * (t.ultimo_recebimento - t.vencimento), 2)
                else 0 end as devido
      from public.titulos t
      join p on t.ultimo_recebimento >= (p.m - interval '5 months')::date and t.ultimo_recebimento < (p.m + interval '1 month')::date
      cross join cfg
      left join public.clientes c on c.cnpj = t.cnpj
     where lower(trim(t.situacao)) = 'recebido'
       and not (coalesce(t.conta_corrente, '') ilike '%perda%')
  ),
  mes as (select * from rec, p where rec.m = p.m),
  ant as (select coalesce(sum(recebido), 0) as v from rec, p where rec.m = (p.m - interval '1 month')::date),
  tot as (
    select coalesce(sum(recebido), 0) as recebido,
           coalesce(sum(recebido) filter (where atraso), 0) as recebido_atraso,
           coalesce(sum(devido), 0) as devido,
           count(*) filter (where atraso) as qtd_atraso,
           count(*) filter (where atraso and recebido > 0) as qtd_com_encargo,
           count(*) filter (where atraso and recebido = 0) as qtd_sem_encargo
      from mes
  ),
  serie as (
    select jsonb_agg(jsonb_build_object('competencia', g.m, 'recebido', round(coalesce(s.recebido, 0), 2), 'devido', round(coalesce(s.devido, 0), 2)) order by g.m) as j
      from p, lateral generate_series(p.m - interval '5 months', p.m, interval '1 month') as g(m)
      left join lateral (select sum(recebido) as recebido, sum(devido) as devido from rec where rec.m = g.m::date) s on true
  ),
  top as (
    select jsonb_agg(x order by (x->>'recebido')::numeric desc) as j
      from (
        select jsonb_build_object('cnpj', cnpj, 'cliente', max(cliente), 'recebido', round(sum(recebido), 2), 'devido', round(sum(devido), 2), 'titulos', count(*)) as x
          from mes where atraso group by cnpj
         order by sum(recebido) desc, sum(devido) desc limit 8
      ) q
  )
  select jsonb_build_object(
           'competencia', p.m,
           'recebido', round(tot.recebido, 2),
           'recebido_atraso', round(tot.recebido_atraso, 2),
           'devido', round(tot.devido, 2),
           'diferenca', round(tot.devido - tot.recebido_atraso, 2),
           'pct_cobrado', case when tot.devido > 0 then round(tot.recebido_atraso / tot.devido, 4) end,
           'qtd_pagos_atraso', tot.qtd_atraso,
           'qtd_com_encargo', tot.qtd_com_encargo,
           'qtd_sem_encargo', tot.qtd_sem_encargo,
           'mes_anterior', round(ant.v, 2),
           'variacao', case when ant.v > 0 then round((tot.recebido - ant.v) / ant.v, 4) end,
           'serie', coalesce(serie.j, '[]'::jsonb),
           'top_clientes', coalesce(top.j, '[]'::jsonb))
    from p, tot, ant, serie, top;
$$;

revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;

notify pgrst, 'reload schema';

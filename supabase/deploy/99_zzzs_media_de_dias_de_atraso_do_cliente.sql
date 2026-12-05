-- ProFin — atualização 0197 (média de dias de atraso do cliente, para o Score preditivo e a ficha do cliente). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0197 — Média de dias de atraso do cliente.
-- vw_cliente_atraso_medio: por CNPJ, a média de dias de atraso das faturas que atrasaram — fatura paga com atraso (último recebimento − vencimento, só se passou do vencimento)
-- e fatura ainda vencida em aberto (dias vencidos hoje) — com a quantidade dessas faturas e o maior atraso. Fatura paga em dia não entra na média (é a média do atraso, não do prazo).
-- Alimenta o Score preditivo e a ficha do cliente. Pode ser rodado de novo sem erro.

create or replace view public.vw_cliente_atraso_medio with (security_invoker = true) as
select v.cnpj,
       round(avg(d.dias)::numeric, 1)  as media_dias_atraso,
       count(*)::int                   as faturas_com_atraso,
       max(d.dias)::int                as maior_atraso_dias
  from public.vw_titulos v
 cross join lateral (select case when v.pago and v.ultimo_recebimento is not null then (v.ultimo_recebimento - v.vencimento)
                                 when v.vencido then v.dias_vencidos end as dias) d
 where d.dias > 0
 group by v.cnpj;

grant select on public.vw_cliente_atraso_medio to authenticated;
notify pgrst, 'reload schema';
select public.registrar_versao(197, 'media_de_dias_de_atraso_do_cliente');

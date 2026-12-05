-- ProFin — atualização 0029 (lista de títulos que entram na PDD no mês: só os em aberto). Para bancos que JÁ rodaram 0028. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0029 — "Títulos que entram na PDD no mês": só títulos em aberto.
-- A lista passa a mostrar apenas o que ainda está em aberto (inclui recebimento parcial, que continua com saldo); o título já pago ou já
-- reconhecido como perda deixa de aparecer. O movimento mensal da PDD (nova provisão, baixas e saldo) não muda: continua usando todos os títulos.

create or replace function public.fn_pdd_titulos(p_mes date)
returns table (nota_fiscal text, cnpj text, cliente text, numero_contrato text, vencimento date, cruza date, base numeric,
               valor_a_receber numeric, dias_hoje int, situacao_pdd text, ultimo_recebimento date, perda_mes date,
               recuperacao_judicial boolean, em_cartorio boolean)
language sql stable as $$
  select t.nota_fiscal, t.cnpj, t.cliente, t.numero_contrato, t.vencimento, t.cruza, t.base, t.valor_a_receber, t.dias_hoje,
         t.situacao_pdd, t.ultimo_recebimento, t.perda_mes, t.recuperacao_judicial, t.em_cartorio
    from public.vw_pdd_titulos t
   where t.mes_entrada = date_trunc('month', p_mes)::date
     and t.situacao_pdd in ('aberto', 'parcial')          -- só o que continua em aberto (pago e perda reconhecida saem da lista)
   order by t.cruza, t.cliente
$$;

revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;

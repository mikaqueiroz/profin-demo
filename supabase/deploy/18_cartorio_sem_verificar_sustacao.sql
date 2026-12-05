-- ProFin — atualização 0018 (cartório: só cobra a emissão da carta; carta emitida não gera mais "verificar sustação"). Para bancos que JÁ rodaram 0017. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo. Só recria a visão do Cartório.

-- ProFin 0018 — Cartório: "verificar sustação" deixa de ser cobrado.
-- A ação pendente só existe para título protestado e PAGO SEM carta de anuência emitida (emitir a carta).
-- Com a carta emitida, o Financeiro não tem mais nada a questionar. Mesmas colunas da visão anterior; pode ser rodado de novo.

create or replace view public.vw_cartorio with (security_invoker = true) as
select x.nota_fiscal, x.data_envio, x.valor_protesto, x.data_protesto, x.aceito, x.protestado_sustado,
       x.status_pagamento, x.data_pagamento, x.enviado_assessoria, x.carta_anuencia, x.observacao,
       x.id_omie, x.cnpj, x.cliente, x.vencimento, x.valor_conta, x.valor_a_receber, x.situacao_titulo, x.dias_vencidos,
       (x.quitado and not x.lancado_perda)                         as titulo_pago,
       x.numero_contrato, x.titulo_encontrado,
       x.lancado_perda,
       x.perda_mes,
       case when x.lancado_perda then coalesce(nullif(x.perda_valor, 0), x.valor_conta) end as perda_valor,
       case when x.lancado_perda                              then 'perda'
            when x.s like '%cancelad%'                        then 'cancelado'
            when x.quitado                                    then 'pago'
            when x.s like 'recebido parcialmente%'            then 'parcial'
            when x.s like 'atrasad%'                          then 'atrasado'
            when x.s like 'a vencer%'                         then 'a_vencer'
            else 'outro' end                                   as situacao_grupo,
       case when x.carta_anuencia                             then 'emitida'
            when x.protestado_sustado = 'sustado'             then 'sustado'
            when x.lancado_perda                              then 'perda'
            when x.quitado and x.protestado_sustado = 'protestado' then 'pendente'
            else 'sem_carta' end                               as carta_situacao,
       case when x.lancado_perda or x.protestado_sustado = 'sustado' then null
            when x.quitado and x.protestado_sustado = 'protestado' and not x.carta_anuencia then 'emitir_carta'
            when x.quitado and x.protestado_sustado is null                                 then 'confirmar_cancelamento'
       end                                                         as acao,
       x.perda_registrada                                          as perda
  from (
    select ct.nota_fiscal, ct.data_envio, ct.valor_protesto, ct.data_protesto, ct.aceito, ct.protestado_sustado,
           ct.status_pagamento, ct.data_pagamento, ct.enviado_assessoria, ct.carta_anuencia, ct.observacao,
           t.id_omie, t.cnpj,
           coalesce(c.nome_fantasia, c.razao_social, ct.cliente_origem)             as cliente,
           coalesce(t.vencimento, ct.vencimento_origem)                             as vencimento,
           coalesce(t.valor_conta, ct.valor_origem)                                 as valor_conta,
           t.valor_a_receber,
           coalesce(t.situacao, ct.status_pagamento)                                as situacao_titulo,
           coalesce(t.dias_vencidos, 0)                                             as dias_vencidos,
           coalesce(t.numero_contrato, ct.contrato_origem)                          as numero_contrato,
           (t.id_omie is not null)                                                  as titulo_encontrado,
           coalesce(t.pago, lower(trim(ct.status_pagamento)) = 'recebido', false)   as quitado,
           (ct.perda or pl.nota_fiscal is not null or coalesce(t.conta_corrente, '') ilike '%perda%') as lancado_perda,
           ct.perda as perda_registrada,
           coalesce(pl.mes_baixa, ct.perda_mes)                                     as perda_mes,
           coalesce(pl.valor, ct.perda_valor)                                       as perda_valor,
           lower(trim(coalesce(t.situacao, ct.status_pagamento, '')))               as s
      from public.cartorio ct
      left join public.vw_titulos t on t.nota_fiscal = ct.nota_fiscal
      left join public.clientes c on c.cnpj = t.cnpj
      left join public.perdas pl on pl.nota_fiscal = ct.nota_fiscal
  ) x;

revoke all on public.vw_cartorio from anon;
grant select on public.vw_cartorio to authenticated;

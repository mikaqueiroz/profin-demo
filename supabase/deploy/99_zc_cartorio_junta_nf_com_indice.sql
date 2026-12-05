-- ProFin — atualização 0128 (Cartório: corrige a lentidão da 0127, que deixava a tela em branco). Para bancos que JÁ rodaram 0127. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0128 — Cartório: corrige a lentidão da 0127 (a tela de Cartório ficava em branco por estourar o tempo limite).
-- Com a segurança por linha ligada, o banco não usa índice em condição que chama função que não é “leakproof” (fn_nf_chave): cada nota do cartório varria todos os títulos
-- (cerca de 10 s para as 385 notas, contra 0,06 s sem a segurança). A junção passa a comparar o texto da NF com as variantes da nota do cartório (sem zeros e com zeros à esquerda
-- até 10 dígitos), só com igualdade de texto, que usa o índice de nota_fiscal. O índice por expressão da 0127 não serve e sai. Mesmas colunas e mesma regra de escolha do título.
-- Pode ser rodado de novo sem erro.

drop index if exists public.ix_titulos_nf_chave;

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
      -- título da nota: o número da NF pode se repetir (NF antiga “1499” e a nota nova “00001499”, que o Omie guarda com zeros à esquerda), então escolhe o que combina com o registro do cartório
      -- as variantes do número da NF (sem zeros e com zeros à esquerda) são calculadas à parte (offset 0 impede o planejador de juntar a expressão de volta): a condição na busca fica só
      -- “nota_fiscal = qualquer das chaves”, igualdade de texto que usa o índice mesmo com a segurança por linha ligada
      left join lateral (select array[ct.nota_fiscal, public.fn_nf_chave(ct.nota_fiscal), lpad(public.fn_nf_chave(ct.nota_fiscal), 6, '0'), lpad(public.fn_nf_chave(ct.nota_fiscal), 7, '0'),
                                      lpad(public.fn_nf_chave(ct.nota_fiscal), 8, '0'), lpad(public.fn_nf_chave(ct.nota_fiscal), 9, '0'), lpad(public.fn_nf_chave(ct.nota_fiscal), 10, '0')] as chaves offset 0) k on true
      left join lateral (
        select v.* from public.vw_titulos v
         where v.nota_fiscal = any (k.chaves)
         order by
           -- 1º o que a própria planilha do cartório diz (contrato, vencimento e valor de origem)
           (case when ct.contrato_origem   is not null and v.numero_contrato is distinct from ct.contrato_origem then 1 else 0 end)
           + (case when ct.vencimento_origem is not null and v.vencimento <> ct.vencimento_origem then 1 else 0 end)
           + (case when ct.valor_origem      is not null and abs(v.valor_conta - ct.valor_origem) > 0.01 then 1 else 0 end),
           -- 2º a linha do tempo: o título não pode ter sido quitado antes de ir ao cartório nem vencer depois do envio
           (case when ct.data_envio is not null and v.pago and v.ultimo_recebimento is not null and v.ultimo_recebimento < ct.data_envio then 1 else 0 end),
           (case when ct.data_envio is not null and v.vencimento > ct.data_envio then 1 else 0 end),
           -- 3º o mesmo texto de NF e o vencimento mais perto do envio
           (case when v.nota_fiscal = ct.nota_fiscal then 0 else 1 end),
           abs(coalesce(ct.data_envio, public.hoje()) - v.vencimento)
         limit 1) t on true
      left join public.clientes c on c.cnpj = t.cnpj
      left join public.perdas pl on pl.nota_fiscal = ct.nota_fiscal
  ) x;

grant select on public.vw_cartorio to authenticated;

notify pgrst, 'reload schema';
select public.registrar_versao(128, 'cartorio_junta_nf_com_indice');

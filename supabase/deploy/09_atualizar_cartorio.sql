-- ProFin — atualização 0009 (importação do cartório). Para bancos que JÁ rodaram 00_instalar_tudo.sql antes desta versão.
-- Rode uma vez no SQL Editor. É seguro: só adiciona colunas e atualiza a visão do Cartório.

-- ProFin 0009 — Importação do cartório existente (planilha "3_EM CARTÓRIO").
-- Notas antigas (pagas, de contratos cancelados) podem não existir mais na exportação de Contas a Receber.
-- Guardamos o que a planilha sabe (contrato, cliente, vencimento, valor) para a tela de Cartório não ficar
-- com linhas vazias; quando o título existir no ProFin, os dados do título têm prioridade.

alter table public.cartorio
  add column if not exists contrato_origem   text,
  add column if not exists cliente_origem    text,
  add column if not exists vencimento_origem date,
  add column if not exists valor_origem      numeric(14, 2);

-- Mesmas colunas de antes (mesma ordem e tipos) + novas no final.
create or replace view public.vw_cartorio with (security_invoker = true) as
select ct.nota_fiscal, ct.data_envio, ct.valor_protesto, ct.data_protesto, ct.aceito, ct.protestado_sustado,
       ct.status_pagamento, ct.data_pagamento, ct.enviado_assessoria, ct.carta_anuencia, ct.observacao,
       t.id_omie, t.cnpj,
       coalesce(c.nome_fantasia, c.razao_social, ct.cliente_origem)             as cliente,
       coalesce(t.vencimento, ct.vencimento_origem)                             as vencimento,
       coalesce(t.valor_conta, ct.valor_origem)                                 as valor_conta,
       t.valor_a_receber,
       coalesce(t.situacao, ct.status_pagamento)                                as situacao_titulo,
       coalesce(t.dias_vencidos, 0)                                             as dias_vencidos,
       coalesce(t.pago, lower(trim(ct.status_pagamento)) = 'recebido', false)   as titulo_pago,
       coalesce(t.numero_contrato, ct.contrato_origem)                          as numero_contrato,
       (t.id_omie is not null)                                                  as titulo_encontrado
  from public.cartorio ct
  left join public.vw_titulos t on t.nota_fiscal = ct.nota_fiscal
  left join public.clientes c on c.cnpj = t.cnpj;

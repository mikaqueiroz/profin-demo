-- ProFin — atualização 0011 (cartório: carta de anuência, sustação e perdas). Para bancos que JÁ rodaram 0010.
-- Rode uma vez no SQL Editor, ANTES de publicar o site novo. Adiciona colunas ao cartório e atualiza as visões do Cartório.

-- ProFin 0011 — Cartório: carta de anuência, sustação do protesto e lançamentos como perda.
--
-- Título lançado como PERDA no Omie (conta "Inadimplência - Perdas") ou reconhecido na planilha de Gestão de
-- Perdas e PDD aparece como "Recebido", mas ninguém pagou: não gera carta de anuência e precisa ser contabilizado à parte.
-- Protestado e PAGO de verdade pede ação: emitir a carta de anuência; com a carta emitida, verificar se o protesto foi sustado.

alter table public.cartorio
  add column if not exists perda       boolean not null default false,   -- lançado/reconhecido como perda
  add column if not exists perda_mes   date,                              -- mês da baixa contábil (dia 1)
  add column if not exists perda_valor numeric(14, 2);                    -- valor reconhecido como perda

-- Registros já importados: a planilha do cartório guardava “PERDA” só como texto na observação.
update public.cartorio
   set perda = true,
       observacao = nullif(trim(regexp_replace(observacao, '\s*\[Planilha: PERDA\]', '', 'gi')), '')
 where observacao ilike '%[Planilha: PERDA]%';

-- Colunas novas ficam no FIM da view (create or replace não reordena).
create or replace view public.vw_cartorio with (security_invoker = true) as
select x.nota_fiscal, x.data_envio, x.valor_protesto, x.data_protesto, x.aceito, x.protestado_sustado,
       x.status_pagamento, x.data_pagamento, x.enviado_assessoria, x.carta_anuencia, x.observacao,
       x.id_omie, x.cnpj, x.cliente, x.vencimento, x.valor_conta, x.valor_a_receber, x.situacao_titulo, x.dias_vencidos,
       (x.quitado and not x.lancado_perda)                         as titulo_pago,       -- pago de verdade (perda não conta)
       x.numero_contrato, x.titulo_encontrado,
       x.lancado_perda,
       x.perda_mes,
       case when x.lancado_perda then coalesce(x.perda_valor, x.valor_conta) end as perda_valor,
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
       -- Ação do dia a dia: o que o Financeiro precisa fazer neste título
       case when x.lancado_perda or x.protestado_sustado = 'sustado' then null
            when x.quitado and x.protestado_sustado = 'protestado' and not x.carta_anuencia then 'emitir_carta'
            when x.quitado and x.protestado_sustado = 'protestado' and x.carta_anuencia     then 'verificar_sustacao'
            when x.quitado and x.protestado_sustado is null                                 then 'confirmar_cancelamento'
       end                                                         as acao,
       x.perda_registrada                                          as perda      -- marcação manual/da planilha (editável)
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
           (ct.perda or coalesce(t.conta_corrente, '') ilike '%perda%')             as lancado_perda,
           ct.perda as perda_registrada, ct.perda_mes, ct.perda_valor,
           lower(trim(coalesce(t.situacao, ct.status_pagamento, '')))               as s
      from public.cartorio ct
      left join public.vw_titulos t on t.nota_fiscal = ct.nota_fiscal
      left join public.clientes c on c.cnpj = t.cnpj
  ) x;

-- Totais por mês de baixa contábil (perdas reconhecidas), para o painel do cartório.
create or replace view public.vw_cartorio_perdas_mes with (security_invoker = true) as
select perda_mes as mes, count(*)::int as qtd, coalesce(sum(perda_valor), 0) as valor
  from public.vw_cartorio
 where lancado_perda
 group by perda_mes;

grant select on public.vw_cartorio, public.vw_cartorio_perdas_mes to authenticated;

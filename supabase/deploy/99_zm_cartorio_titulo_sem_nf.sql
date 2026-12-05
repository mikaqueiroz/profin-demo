-- ProFin — atualização 0140 (Cartório e assessoria também para título sem nota fiscal, ex.: multas). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo. Cria uma coluna calculada em titulos (reescreve a tabela; leva alguns segundos).

-- ProFin 0140 — Cartório e assessoria também para título SEM nota fiscal (ex.: multas, que só têm o nº do documento).
--   O registro do cartório é identificado pela nota fiscal; título sem NF ficava impossível de enviar a cartório.
--   • titulos.chave_cartorio (coluna calculada, com índice): a própria NF quando existe; sem NF, "DOC-<cnpj>-<documento>"
--     (o CNPJ evita que o mesmo nº de documento de dois clientes vire o mesmo registro; o prefixo evita confundir com uma NF de mesmo número).
--   • vw_titulos passa a expor essa chave como nota_fiscal. Todas as telas e views que ligam cartório e título (Notas fiscais, Cartório,
--     Pipeline, score, Assessoria, Perdas/PDD) passam a funcionar para título sem NF sem mudar mais nada. Título COM nota fiscal não muda.
--   • A tabela titulos continua com a nota_fiscal verdadeira (vazia nesses títulos): faturamento, assiduidade e fechamento seguem iguais.
--   • Efeito: a fila "Encaminhar perdas" da PDD (vw_pdd_a_encaminhar, que exige nota_fiscal) passa a listar também títulos sem NF que já
--     cruzaram o marco da PDD; a perda é lançada com a mesma chave. Totais de perdas e PDD do mês não mudam.
-- Pode ser rodado de novo sem erro.

alter table public.titulos add column if not exists chave_cartorio text generated always as (
  coalesce(nota_fiscal,
           case when nullif(btrim(numero_documento), '') is not null
                then 'DOC-' || coalesce(cnpj, '') || '-' || btrim(numero_documento) end)
) stored;

create index if not exists ix_titulos_chave_cartorio on public.titulos (chave_cartorio);

create or replace view public.vw_titulos with (security_invoker = true) as
select b.*,
       case when b.vencido then public.hoje() - b.vencimento else 0 end as dias_vencidos
  from (
    select t.id_omie, t.numero_documento, t.parcela, t.chave_cartorio as nota_fiscal, t.cnpj, t.numero_contrato,
           t.situacao, t.valor_conta, t.valor_a_receber, t.valor_recebido,
           t.emissao, t.vencimento, t.ultimo_recebimento, t.conta_corrente, t.categoria,
           -- Em aberto: "A vencer" / "Atrasado…" / "Recebido Parcialmente" com saldo a receber
           ( (lower(trim(t.situacao)) like 'a vencer%'
              or lower(trim(t.situacao)) like 'atrasad%'
              or lower(trim(t.situacao)) like 'recebido parcialmente%')
             and t.valor_a_receber > 0 )                                  as em_aberto,
           -- Vencido: em aberto, "Atrasado…" ou "Recebido Parcialmente", vencimento anterior a hoje
           ( (lower(trim(t.situacao)) like 'atrasad%'
              or lower(trim(t.situacao)) like 'recebido parcialmente%')
             and t.valor_a_receber > 0
             and t.vencimento < public.hoje() )                           as vencido,
           (lower(trim(t.situacao)) like 'cancelad%')                     as cancelado,
           (lower(trim(t.situacao)) in ('recebido', 'liquidado'))         as pago,
           (coalesce(t.conta_corrente, '') ilike 'recupera%judicial%')    as recuperacao_judicial
      from public.titulos t
  ) b;

notify pgrst, 'reload schema';
select public.registrar_versao(140, 'cartorio_titulo_sem_nf');

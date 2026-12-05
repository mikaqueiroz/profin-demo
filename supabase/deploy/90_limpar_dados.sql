-- ProFin — apaga TODOS os dados de negócio (demonstração ou carga errada).
-- Mantém: usuários e perfis, parâmetros, régua de cobrança, régua de renovação e o domínio permitido.
-- Irreversível. Depois, carregue os dados reais em Importações.

truncate table
  public.assiduidade_ciente, public.assiduidade_validacoes,
  public.renovacao_etapas_feitas, public.renovacao_ciclos, public.renovacao_perfil, public.indices_correcao,
  public.interacoes_cobranca, public.cobranca_casos, public.negociacoes, public.cartorio,
  public.excecoes_faturamento, public.score_atual, public.snapshot_score, public.snapshot_indicadores,
  public.assessoria_titulos, public.assessoria_snapshots,
  public.importacoes_log, public.audit_log,
  public.titulos, public.contratos, public.clientes
restart identity cascade;

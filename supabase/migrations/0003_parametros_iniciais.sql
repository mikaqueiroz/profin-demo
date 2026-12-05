-- ProFin 0003 — Parâmetros e régua iniciais (documentação, seção 7).
-- Tudo aqui é ajustável pela tela de Configurações; cada alteração gera uma nova
-- versão (vigente_desde) e fica na trilha de auditoria.

insert into public.parametros (chave, valor, descricao, grupo, vigente_desde) values
  -- 7.1 Carteira do cliente (valor mensal do contrato)
  ('carteira_bronze_ate', 1000,  'Carteira Bronze: valor mensal até (R$)',  'carteira', date '2000-01-01'),
  ('carteira_silver_ate', 2000,  'Carteira Silver: valor mensal até (R$)',  'carteira', date '2000-01-01'),
  ('carteira_gold_ate',   7000,  'Carteira Gold: valor mensal até (R$); acima = Diamond', 'carteira', date '2000-01-01'),
  -- 7.2 Encargos (validar com o Jurídico antes de publicar)
  ('multa_pct',           0.02,   'Multa sobre o valor em aberto do título',       'encargos', date '2000-01-01'),
  ('juros_dia_pct',       0.0003, 'Juros ao dia (0,03% a.d.) × dias vencidos',     'encargos', date '2000-01-01'),
  ('custas_cartorio',     22.49,  'Custas de cartório (R$ 9,19 + R$ 13,30)',        'encargos', date '2000-01-01'),
  ('honorarios_pct',      0.10,   'Honorários da assessoria de cobrança',          'encargos', date '2000-01-01'),
  -- 7.4 / 7.5 Assiduidade e renovações
  ('faturamento_tolerancia_dias', 7, 'Tolerância (dias antes do mês) para considerar o título faturado', 'assiduidade', date '2000-01-01'),
  ('assiduidade_ciclo_ultima_nf', 1, 'Contratos trimestral/semestral/anual: devido quando já passou a periodicidade desde a última NF (1) ou só no mês de aniversário da vigência (0)', 'assiduidade', date '2000-01-01'),
  ('meta_assiduidade',    0.98,   'Meta de assiduidade de faturamento',            'metas', date '2000-01-01'),
  ('meta_renovacao',      0.98,   'Meta de renovação de contratos',                'metas', date '2000-01-01'),
  ('renovacao_alerta_1',  30,     'Alerta de renovação: vence em até (dias)',      'renovacao', date '2000-01-01'),
  ('renovacao_alerta_2',  60,     'Alerta de renovação: vence em até (dias)',      'renovacao', date '2000-01-01'),
  -- 7.7 Metas de inadimplência
  ('meta_inadimplencia_mes',   65000,  'Meta: inadimplência do mês corrente (R$)', 'metas', date '2000-01-01'),
  ('meta_inadimplencia_total', 180000, 'Meta: inadimplência total (R$)',           'metas', date '2000-01-01'),
  ('meta_inadimplencia_30_180', 70000, 'Meta: inadimplência de 30 a 180 dias (R$)','metas', date '2000-01-01'),
  -- Pipeline de cobrança
  ('sla_sem_contato_dias', 3,     'Vencido sem contato há mais de N dias entra na fila "Hoje"', 'cobranca', date '2000-01-01'),
  ('bloqueio_min_titulos', 3,     'Cliente ativo com N+ títulos em aberto e 1+ vencido = bloqueio previsto', 'cobranca', date '2000-01-01'),
  -- 7.6 Score preditivo (modelo v1 — regressão logística, AUC 0,84)
  ('score_corte_baixo',     10,   'Faixa Baixo: score abaixo de',                   'score', date '2000-01-01'),
  ('score_corte_alto',      25,   'Faixa Alto: score a partir de',                  'score', date '2000-01-01'),
  ('score_atraso_alto_dias', 60,  'Força faixa Alto se atraso atual maior que (dias)', 'score', date '2000-01-01'),
  ('score_atraso_limite_dias', 5, 'Fatura paga com atraso maior que N dias conta como atrasada', 'score', date '2000-01-01'),
  ('score_prior_taxa',      0.093315, 'Taxa de atraso a priori (suavização)',       'score', date '2000-01-01'),
  ('score_prior_peso',      5,    'Peso da taxa a priori (nº de faturas fictícias)', 'score', date '2000-01-01'),
  ('score_intercepto',     -2.615952, 'Intercepto da regressão',                    'score', date '2000-01-01'),
  ('score_b_taxa',          0.667058, 'Coeficiente: taxa de atraso',                'score', date '2000-01-01'),
  ('score_mu_taxa',         0.082568, 'Média de padronização: taxa',                'score', date '2000-01-01'),
  ('score_sd_taxa',         0.090548, 'Desvio de padronização: taxa',               'score', date '2000-01-01'),
  ('score_b_vencidos',      0.386615, 'Coeficiente: títulos vencidos (máx. 5)',     'score', date '2000-01-01'),
  ('score_mu_vencidos',     0.086923, 'Média de padronização: vencidos',            'score', date '2000-01-01'),
  ('score_sd_vencidos',     0.383970, 'Desvio de padronização: vencidos',           'score', date '2000-01-01'),
  ('score_b_valor',         0.068648, 'Coeficiente: ln(valor médio em aberto)',     'score', date '2000-01-01'),
  ('score_mu_valor',        7.017551, 'Média de padronização: valor',               'score', date '2000-01-01'),
  ('score_sd_valor',        1.065948, 'Desvio de padronização: valor',              'score', date '2000-01-01'),
  ('score_b_pagas',        -0.285240, 'Coeficiente: ln(1 + faturas pagas)',         'score', date '2000-01-01'),
  ('score_mu_pagas',        2.659420, 'Média de padronização: pagas',               'score', date '2000-01-01'),
  ('score_sd_pagas',        1.232261, 'Desvio de padronização: pagas',              'score', date '2000-01-01');

-- 7.3 Régua de cobrança. Etapas contíguas por faixa de atraso; PDD (180d) e
-- viabilidade judicial (300d) são MARCOS (decisão a confirmar com a coordenação).
insert into public.regua_etapas (id, ordem, nome, dias_min, dias_max, acao, cor) values
  ('amigavel',   1, 'Cobrança amigável',        1,   15,  'No prazo de cobrança amigável',                                   '#043AD1'),
  ('cartorio',   2, 'Cartório',                 16,  89,  'Encaminhar para cartório (ou acompanhar protesto)',               '#039BA9'),
  ('assessoria', 3, 'Assessoria',               90,  179, 'Assessoria + controle final',                                     '#7594E6'),
  ('notificacao',4, 'Notificação extrajudicial',180, 199, 'Provisão PDD (marco aos 180d) e notificação extrajudicial',       '#CB4D00'),
  ('reversao',   5, 'Campanha de reversão',     200, 249, 'Assessoria – campanha de reversão',                               '#A33F03'),
  ('desagio',    6, 'Deságio de 20%',           250, 299, 'Assessoria – oferecer deságio de 20%',                            '#772D00'),
  ('perda',      7, 'Judicial / Perda',         300, null,'Análise de viabilidade judicial (300d) e reconhecimento de perda (301d+)', '#23262F');

insert into public.regua_marcos (id, dias, nome) values
  ('pdd',          180, 'Provisão PDD'),
  ('viabilidade',  300, 'Análise de viabilidade judicial'),
  ('perda',        301, 'Reconhecimento de perda');

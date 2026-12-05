// Gera os arquivos de supabase/deploy a partir das migrations e do seed de demonstração (uma só fonte de verdade).
//   00_instalar_tudo.sql          → banco completo (migrations 0001…000N)
//   10_dados_demonstracao.sql     → dados FICTÍCIOS para o Supabase (usa os usuários que já entraram; não cria usuários)
//   90_limpar_dados.sql           → apaga todos os dados de negócio (mantém parâmetros, régua e usuários)
// Uso: node scripts/build-deploy.mjs
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs'

mkdirSync('supabase/deploy', { recursive: true })

// 1) instalação completa
const files = readdirSync('supabase/migrations').filter((f) => f.endsWith('.sql')).sort()
let tudo = '-- ProFin — instalação completa do banco (migrations em ordem).\n-- Cole no SQL Editor do Supabase e execute UMA vez, em um projeto novo e vazio.\n-- Antes: confira o domínio em 0001 (padrão example.com).\n\n'
for (const f of files) tudo += `\n-- ═══════════════════════════ ${f} ═══════════════════════════\n${readFileSync('supabase/migrations/' + f, 'utf8')}\n`
writeFileSync('supabase/deploy/00_instalar_tudo.sql', tudo)

// 1b) atualizações para bancos JÁ instalados (cada uma só precisa ser rodada uma vez, em ordem)
writeFileSync('supabase/deploy/09_atualizar_cartorio.sql', '-- ProFin — atualização 0009 (importação do cartório). Para bancos que JÁ rodaram 00_instalar_tudo.sql antes desta versão.\n-- Rode uma vez no SQL Editor. É seguro: só adiciona colunas e atualiza a visão do Cartório.\n\n' + readFileSync('supabase/migrations/0009_cartorio_importacao.sql', 'utf8'))

const cab10 = ['-- ProFin — atualização 0010 (descontos e isenções + risco de churn). Para bancos que JÁ rodaram 00_instalar_tudo.sql antes desta versão.', '-- Rode uma vez no SQL Editor, ANTES de publicar o site novo. Só cria tabelas, funções e visões novas.', '', ''].join('\n')
writeFileSync('supabase/deploy/10_atualizar_concessoes.sql', cab10 + readFileSync('supabase/migrations/0010_concessoes_churn.sql', 'utf8'))

const cab11 = ['-- ProFin — atualização 0011 (cartório: carta de anuência, sustação e perdas). Para bancos que JÁ rodaram 0010.', '-- Rode uma vez no SQL Editor, ANTES de publicar o site novo. Adiciona colunas ao cartório e atualiza as visões do Cartório.', '', ''].join('\n')
writeFileSync('supabase/deploy/11_atualizar_cartorio_perdas.sql', cab11 + readFileSync('supabase/migrations/0011_cartorio_carta_perda.sql', 'utf8'))

const cab12 = ['-- ProFin — atualização 0012 (Perdas e PDD, previsão de fechamento do mês). Para bancos que JÁ rodaram 0011.', '-- Rode uma vez no SQL Editor, ANTES de publicar o site novo. Cria a tabela de perdas, as visões/funções de PDD e a previsão do mês.', '', ''].join('\n')
writeFileSync('supabase/deploy/12_atualizar_perdas_pdd.sql', cab12 + readFileSync('supabase/migrations/0012_perdas_pdd.sql', 'utf8'))

const cab13 = ['-- ProFin — atualização 0013 (lançamentos manuais de perdas e PDD, por competência). Para bancos que JÁ rodaram 0012.', '-- Rode uma vez no SQL Editor, ANTES de publicar o site novo. Cria as tabelas de lançamentos e recria a função de PDD mensal.', '', ''].join('\n')
writeFileSync('supabase/deploy/13_atualizar_lancamentos_manuais.sql', cab13 + readFileSync('supabase/migrations/0013_lancamentos_manuais.sql', 'utf8'))

const cab14 = ['-- ProFin — atualização 0014 (churn: confirmação manual, previsão de churn e relatório semanal). Para bancos que JÁ rodaram 0013.', '-- Rode uma vez no SQL Editor, ANTES de publicar o site novo. Recria a visão de risco de churn e cria as tabelas de acompanhamento e de relatórios.', '', ''].join('\n')
writeFileSync('supabase/deploy/14_atualizar_churn_manual.sql', cab14 + readFileSync('supabase/migrations/0014_churn_manual.sql', 'utf8'))

const cab15 = ['-- ProFin — atualização 0015 (churn confirmado com a data em que foi feito). Para bancos que JÁ rodaram 0014.', '-- Rode uma vez no SQL Editor, ANTES de publicar o site novo. Adiciona a data do churn, atualiza a visão de risco e recria a função de confirmação.', '', ''].join('\n')
writeFileSync('supabase/deploy/15_atualizar_churn_data.sql', cab15 + readFileSync('supabase/migrations/0015_churn_data.sql', 'utf8'))

const cab16 = ['-- ProFin — atualização 0016 (churn: contratos suspensos em retenção). Para bancos que JÁ rodaram 0015. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo. Recria a visão de risco de churn e cria a função de retenção.', '', ''].join('\n')
writeFileSync('supabase/deploy/16_atualizar_churn_retencao.sql', cab16 + readFileSync('supabase/migrations/0016_churn_retencao.sql', 'utf8'))

const cab17 = ['-- ProFin — atualização 0017 (corrige títulos duplicados por importações repetidas do Contas a Receber). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor ANTES de publicar o site novo (e antes de importar de novo). O que for removido fica em titulos_removidos_0017.', '', ''].join('\n')
writeFileSync('supabase/deploy/17_corrigir_titulos_duplicados.sql', cab17 + readFileSync('supabase/migrations/0017_titulos_duplicados.sql', 'utf8'))

const cab18 = ['-- ProFin — atualização 0018 (cartório: só cobra a emissão da carta; carta emitida não gera mais "verificar sustação"). Para bancos que JÁ rodaram 0017. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo. Só recria a visão do Cartório.', '', ''].join('\n')
writeFileSync('supabase/deploy/18_cartorio_sem_verificar_sustacao.sql', cab18 + readFileSync('supabase/migrations/0018_cartorio_sem_verificar_sustacao.sql', 'utf8'))

const cab19 = ['-- ProFin — atualização 0019 (pipeline de cobrança: título protestado sai da coluna Cartório e segue a régua). Para bancos que JÁ rodaram 0018. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo. Só recria as visões da carteira de vencidos e do pipeline.', '', ''].join('\n')
writeFileSync('supabase/deploy/19_pipeline_protestados_na_regua.sql', cab19 + readFileSync('supabase/migrations/0019_pipeline_protestados_na_regua.sql', 'utf8'))

const cab20 = ['-- ProFin — atualização 0020 (fechamento mensal gerado pelo sistema). Para bancos que JÁ rodaram 0019. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo. Cria as funções de indicadores do fechamento e atualiza fechar_mes.', '', ''].join('\n')
writeFileSync('supabase/deploy/20_fechamento_indicadores.sql', cab20 + readFileSync('supabase/migrations/0020_fechamento_indicadores.sql', 'utf8'))

const cab21 = ['-- ProFin — atualização 0021 (sinal por cor nas notas vencidas e perdas em massa a partir da PDD). Para bancos que JÁ rodaram 0020. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join('\n')
writeFileSync('supabase/deploy/21_notas_sinal_perdas_massa.sql', cab21 + readFileSync('supabase/migrations/0021_notas_sinal_perdas_massa.sql', 'utf8'))

const cab22 = ['-- ProFin — atualização 0022 (base de inadimplência, segmentação, reversão, cancelamentos de NF, renegociação e contratos por mês). Para bancos que JÁ rodaram 0021. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo. Depois reimporte o Contas a Receber para preencher a previsão de recebimento.', '', ''].join("\n")
writeFileSync('supabase/deploy/22_fechamento_historico.sql', cab22 + readFileSync('supabase/migrations/0022_fechamento_historico.sql', 'utf8'))

const cab23 = ['-- ProFin — atualização 0023 (fechamento no formato da planilha: matriz mensal com indicadores, segmentação, índices e renovação). Para bancos que JÁ rodaram 0022. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join("\n")
writeFileSync('supabase/deploy/23_fechamento_matriz.sql', cab23 + readFileSync('supabase/migrations/0023_fechamento_matriz.sql', 'utf8'))

const cab24 = ['-- ProFin — atualização 0024 (cancelamentos de NF: pendentes do Contas a Receber e justificativa genérica para os anteriores a 2026). Para bancos que JÁ rodaram 0023. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join("\n")
writeFileSync('supabase/deploy/24_nf_cancelamentos_pendentes.sql', cab24 + readFileSync('supabase/migrations/0024_nf_cancelamentos_pendentes.sql', 'utf8'))

const cab25 = ['-- ProFin — atualização 0025 (fechamento rápido: corrige o erro de tempo limite da tela de Fechamento). Para bancos que JÁ rodaram 0024. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join("\n")
writeFileSync('supabase/deploy/25_fechamento_rapido.sql', cab25 + readFileSync('supabase/migrations/0025_fechamento_rapido.sql', 'utf8'))

const cab26 = ['-- ProFin — atualização 0026 (semáforo das metas na matriz do fechamento). Para bancos que JÁ rodaram 0025. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join("\n")
writeFileSync('supabase/deploy/26_fechamento_semaforo.sql', cab26 + readFileSync('supabase/migrations/0026_fechamento_semaforo.sql', 'utf8'))

const cab27 = ['-- ProFin — atualização 0027 (metas do fechamento em percentual e mês em andamento sem percentuais). Para bancos que JÁ rodaram 0026. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join("\n")
writeFileSync('supabase/deploy/27_fechamento_metas_pct.sql', cab27 + readFileSync('supabase/migrations/0027_fechamento_metas_pct.sql', 'utf8'))

const cab28 = ['-- ProFin — atualização 0028 (fechamento: títulos que venceram no mês e ainda não estavam atrasados no dia do fechamento). Para bancos que JÁ rodaram 0027. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join("\n")
writeFileSync('supabase/deploy/28_fechamento_dia_do_fechamento.sql', cab28 + readFileSync('supabase/migrations/0028_fechamento_dia_do_fechamento.sql', 'utf8'))

const cab29 = ['-- ProFin — atualização 0029 (lista de títulos que entram na PDD no mês: só os em aberto). Para bancos que JÁ rodaram 0028. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join("\n")
writeFileSync('supabase/deploy/29_pdd_titulos_em_aberto.sql', cab29 + readFileSync('supabase/migrations/0029_pdd_titulos_em_aberto.sql', 'utf8'))

const cab30 = ['-- ProFin — atualização 0030 (renovação: perda de ganho dos contratos suspensos e cancelados que poderiam ser renovados no mês). Para bancos que JÁ rodaram 0029. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join('\n')
writeFileSync('supabase/deploy/30_renovacao_perda_ganho.sql', cab30 + readFileSync('supabase/migrations/0030_renovacao_perda_ganho.sql', 'utf8'))

const cab31 = ['-- ProFin — atualização 0031 (renovação: métricas, isentos de renovação e alertas de prazo). Para bancos que JÁ rodaram 0030. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join('\n')
writeFileSync('supabase/deploy/31_renovacao_metricas_alertas.sql', cab31 + readFileSync('supabase/migrations/0031_renovacao_metricas_alertas.sql', 'utf8'))

const cab32 = ['-- ProFin — atualização 0032 (análise de faturamento mensal, todo dia 20). Para bancos que JÁ rodaram 0031. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join('\n')
writeFileSync('supabase/deploy/32_analise_faturamento.sql', cab32 + readFileSync('supabase/migrations/0032_analise_faturamento.sql', 'utf8'))

const cab33 = ['-- ProFin — atualização 0033 (renovação: contrato suspenso/cancelado sai do pipeline e conta como perda de ganho). Para bancos que JÁ rodaram 0032. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join('\n')
writeFileSync('supabase/deploy/33_renovacao_suspensos_fora.sql', cab33 + readFileSync('supabase/migrations/0033_renovacao_suspensos_fora.sql', 'utf8'))

const cab34 = ['-- ProFin — atualização 0034 (renovação: isenção de valor por ticket, renova só o período e o valor permanece). Para bancos que JÁ rodaram 0033. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join('\n')
writeFileSync('supabase/deploy/34_renovacao_isencao_valor.sql', cab34 + readFileSync('supabase/migrations/0034_renovacao_isencao_valor.sql', 'utf8'))

const cab35 = ['-- ProFin — atualização 0035 (pipeline de renovação: mover vários tickets de uma vez). Para bancos que JÁ rodaram 0034. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join('\n')
writeFileSync('supabase/deploy/35_renovacao_mover_em_massa.sql', cab35 + readFileSync('supabase/migrations/0035_renovacao_mover_em_massa.sql', 'utf8'))

const cab36 = ['-- ProFin — atualização 0036 (perda de ganho: sem taxa usa a média dos índices). Para bancos que JÁ rodaram 0035. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join('\n')
writeFileSync('supabase/deploy/36_perda_ganho_media_indices.sql', cab36 + readFileSync('supabase/migrations/0036_perda_ganho_media_indices.sql', 'utf8'))

const cab37 = ['-- ProFin — atualização 0037 (análise de faturamento: motivo em lista suspensa). Para bancos que JÁ rodaram 0036. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join('\n')
writeFileSync('supabase/deploy/37_analise_faturamento_motivo.sql', cab37 + readFileSync('supabase/migrations/0037_analise_faturamento_motivo.sql', 'utf8'))

const cab38 = ['-- ProFin — atualização 0038 (pipeline de cobrança: "Em contato" = aguardando retorno, com data e dias). Para bancos que JÁ rodaram 0037. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join('\n')
writeFileSync('supabase/deploy/38_pipeline_aguardando_retorno.sql', cab38 + readFileSync('supabase/migrations/0038_pipeline_aguardando_retorno.sql', 'utf8'))

const cab39 = ['-- ProFin — atualização 0039 (promessa com valor original ou atualizado; recebimentos de juros e multa do mês). Para bancos que JÁ rodaram 0038. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/39_promessa_base_juros_multa.sql', cab39 + readFileSync('supabase/migrations/0039_promessa_base_juros_multa.sql', 'utf8'))

const cab40 = ['-- ProFin — atualização 0040 (assessoria de cobrança: relatório importado e acompanhamento da régua). Para bancos que JÁ rodaram 0039. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/40_assessoria_cobranca.sql', cab40 + readFileSync('supabase/migrations/0040_assessoria_cobranca.sql', 'utf8'))

const cab41 = ['-- ProFin — atualização 0041 (assessoria: processos encerrados, quitados e devolvidos, e histórico completo). Para bancos que JÁ rodaram 0040. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/41_assessoria_encerrados.sql', cab41 + readFileSync('supabase/migrations/0041_assessoria_encerrados.sql', 'utf8'))

const cab42 = ['-- ProFin — atualização 0042 (fechamento mensal: meses congelados com os valores da planilha). Para bancos que JÁ rodaram 0041. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo. Depois, rode supabase/historico/42_congelar_fechamento_planilha.sql.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/42_fechamento_congelado_planilha.sql', cab42 + readFileSync('supabase/migrations/0042_fechamento_congelado_planilha.sql', 'utf8'))

const cab43 = ['-- ProFin — atualização 0043 (renovação: valores atualizados por serviço, a partir do relatório de faturamento por serviço do período anterior). Para bancos que JÁ rodaram 0042. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/43_renovacao_valores_servico.sql', cab43 + readFileSync('supabase/migrations/0043_renovacao_valores_servico.sql', 'utf8'))

const cab44 = ['-- ProFin — atualização 0044 (título excluído no Omie sai da cobrança). Para bancos que JÁ rodaram 0043. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/44_reconciliar_titulos_omie.sql', cab44 + readFileSync('supabase/migrations/0044_reconciliar_titulos_omie.sql', 'utf8'))

const cab45 = ['-- ProFin — atualização 0045 (performance financeira dos clientes novos: atrasos, radar do analista e risco de churn). Para bancos que JÁ rodaram 0044. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/45_performance_novos_clientes.sql', cab45 + readFileSync('supabase/migrations/0045_performance_novos_clientes.sql', 'utf8'))

const cab46 = ['-- ProFin — atualização 0046 (faturamento PoC: cálculo por contrato, comparativo com o mês anterior e exceções de cadastro). Para bancos que JÁ rodaram 0045. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/46_faturamento_poc.sql', cab46 + readFileSync('supabase/migrations/0046_faturamento_poc.sql', 'utf8'))

const cab47 = ['-- ProFin — atualização 0047 (faturamento: cadastro de cliente e serviço pelo ProFin, histórico do contratado, etapa de conferência e validações do passo a passo). Para bancos que JÁ rodaram 0046. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/47_faturamento_cadastro_servicos.sql', cab47 + readFileSync('supabase/migrations/0047_faturamento_cadastro_servicos.sql', 'utf8'))

const cab48 = ['-- ProFin — atualização 0048 (contratos anuais: controle de placa adicional, condições por vigência e faturamento do ciclo). Para bancos que JÁ rodaram 0047. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/48_contratos_anuais.sql', cab48 + readFileSync('supabase/migrations/0048_contratos_anuais.sql', 'utf8'))

const cab49 = ['-- ProFin — atualização 0049 (régua: contato ligado aos títulos, cobrança recomeça do zero quando o título conversado é pago e SLA de pagamento; análise de faturamento reavaliada a cada importação). Para bancos que JÁ rodaram 0048. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/49_regua_titulos_sla_analise.sql', cab49 + readFileSync('supabase/migrations/0049_regua_titulos_sla_analise_reavaliada.sql', 'utf8'))

const cab50 = ['-- ProFin — atualização 0050 (previsão de recebimento diária dentro do mês, no Dashboard). Para bancos que JÁ rodaram 0049. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/50_previsao_recebimento_diaria.sql', cab50 + readFileSync('supabase/migrations/0050_previsao_recebimento_diaria.sql', 'utf8'))

const cab51 = ['-- ProFin — atualização 0051 (conferência de faturamento: serviços de multas pelo uso próprio, andamento por contrato e mudanças do cadastro). Para bancos que JÁ rodaram 0050. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/51_faturamento_multas_andamento.sql', cab51 + readFileSync('supabase/migrations/0051_faturamento_multas_andamento.sql', 'utf8'))

const cab52 = ['-- ProFin — atualização 0052 (faturamento: a comparação com o mês anterior usa o que o ProFin já calculou no mês anterior). Para bancos que JÁ rodaram 0051. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/52_faturamento_base_mes_anterior.sql', cab52 + readFileSync('supabase/migrations/0052_faturamento_base_mes_anterior.sql', 'utf8'))

const cab53 = ['-- ProFin — atualização 0053 (faturamento: vínculo nos dois sentidos com o relatório de serviços do Omie). Para bancos que JÁ rodaram 0052. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/53_faturamento_vinculo_contratos.sql', cab53 + readFileSync('supabase/migrations/0053_faturamento_vinculo_contratos.sql', 'utf8'))

const cab54 = ['-- ProFin — atualização 0054 (faturamento: motivo de cancelamento como campo do cadastro, com a lista do Financeiro). Para bancos que JÁ rodaram 0053. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/54_faturamento_motivo_cancelamento.sql', cab54 + readFileSync('supabase/migrations/0054_faturamento_motivo_cancelamento.sql', 'utf8'))

const cab55 = ['-- ProFin — atualização 0055 (faturamento: visão por contrato com as placas somadas e edição do serviço em todas as unidades do contrato). Para bancos que JÁ rodaram 0054. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/55_faturamento_contratos_servicos.sql', cab55 + readFileSync('supabase/migrations/0055_faturamento_contratos_servicos.sql', 'utf8'))

const cab56 = ['-- ProFin — atualização 0056 (faturamento: preço por modo e faixa que substitui ou cobra adicional no PLACA-FAIXA). Para bancos que JÁ rodaram 0055. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/56_faturamento_faixa_modo.sql', cab56 + readFileSync('supabase/migrations/0056_faturamento_faixa_modo.sql', 'utf8'))

const cab57 = ['-- ProFin — atualização 0057 (faturamento: vincular unidades aos contratos do Omie, inclusive as novas do consolidado). Para bancos que JÁ rodaram 0056. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/57_faturamento_vincular_unidades.sql', cab57 + readFileSync('supabase/migrations/0057_faturamento_vincular_unidades.sql', 'utf8'))

const cab58 = ['-- ProFin — atualização 0058 (faturamento: unidade em mais de um contrato, só ATIVO/SUSPENSO no cadastro, abas de Unidades e Empresas com códigos do Omie). Para bancos que JÁ rodaram 0057. Pode ser rodado de novo sem erro.', '-- ATENÇÃO: ao rodar, os itens INATIVO e CANCELADO são arquivados (fat_itens_removidos, restaurável) e apagados do cadastro; ficam os que cobraram no último ciclo calculado.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/58_faturamento_unidades_empresas.sql', cab58 + readFileSync('supabase/migrations/0058_faturamento_unidades_empresas.sql', 'utf8'))

const cab59 = ['-- ProFin — atualização 0059 (faturamento: código do Omie = número do contrato ano/xxxxx; cadastro só com ATIVO e SUSPENSO). Para bancos que JÁ rodaram 0058. Pode ser rodado de novo sem erro.', '-- ATENÇÃO: ao rodar, os itens IMPLANTAÇÃO, APOIO e EM TESTES (e INATIVO/CANCELADO que sobraram) são arquivados em fat_itens_removidos e apagados do cadastro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/59_faturamento_codigo_omie_contrato.sql', cab59 + readFileSync('supabase/migrations/0059_faturamento_codigo_omie_contrato.sql', 'utf8'))

const cab60 = ['-- ProFin — atualização 0060 (faturamento: início e conclusão da conferência de cada mês). Para bancos que JÁ rodaram 0059. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/60_faturamento_conferencia_mes.sql', cab60 + readFileSync('supabase/migrations/0060_faturamento_conferencia_mes.sql', 'utf8'))

const cab61 = ['-- ProFin — atualização 0061 (faturamento: a lista de unidades × contrato estourava o tempo com o volume real; agora responde em fração de segundo). Para bancos que JÁ rodaram 0060. Pode ser rodado de novo sem erro.', '-- Só SQL: não precisa publicar o site de novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/61_faturamento_unidades_desempenho.sql', cab61 + readFileSync('supabase/migrations/0061_faturamento_unidades_desempenho.sql', 'utf8'))

const cab62 = ['-- ProFin — atualização 0062 (faturamento: contrato suspenso/cancelado/inativo é só sinalizado, não é pendência). Para bancos que JÁ rodaram 0061. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/62_faturamento_contrato_nao_ativo_sinalizado.sql', cab62 + readFileSync('supabase/migrations/0062_faturamento_contrato_nao_ativo_sinalizado.sql', 'utf8'))

const cab63 = ['-- ProFin — atualização 0063 (faturamento: ativar/suspender/desativar unidades, “sem contrato do Omie” concluído, contratos com ativos e suspensos, consulta de implantação). Para bancos que JÁ rodaram 0062. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/63_faturamento_unidades_status_sem_vinculo.sql', cab63 + readFileSync('supabase/migrations/0063_faturamento_unidades_status_sem_vinculo.sql', 'utf8'))

const cab64 = ['-- ProFin — atualização 0064 (faturamento: preencher os vínculos das unidades pendentes pela planilha da BASE com “Código contrato”). Para bancos que JÁ rodaram 0063. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/64_faturamento_planilha_vinculos.sql', cab64 + readFileSync('supabase/migrations/0064_faturamento_planilha_vinculos.sql', 'utf8'))

const cab65 = ['-- ProFin — atualização 0065 (faturamento: somar as placas das unidades do contrato é a REGRA do PLACA-FAIXA; por unidade é a exceção). Para bancos que JÁ rodaram 0064. Pode ser rodado de novo sem erro.', '-- ATENÇÃO: muda o valor calculado dos contratos com várias unidades em serviço por faixa (o piso passa a valer uma vez sobre o total). Recalcule o faturamento depois.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/65_faturamento_soma_placas_regra.sql', cab65 + readFileSync('supabase/migrations/0065_faturamento_soma_placas_regra.sql', 'utf8'))

const cab66 = ['-- ProFin — atualização 0066 (faturamento: vincular cada serviço do contrato às unidades). Para bancos que JÁ rodaram 0065. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/66_faturamento_servico_unidades.sql', cab66 + readFileSync('supabase/migrations/0066_faturamento_servico_unidades.sql', 'utf8'))

const cab67 = ['-- ProFin — atualização 0067 (faturamento: o tipo no Omie é do contrato; excluir serviços). Para bancos que JÁ rodaram 0066. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/67_faturamento_projeto_contrato_excluir.sql', cab67 + readFileSync('supabase/migrations/0067_faturamento_projeto_contrato_excluir.sql', 'utf8'))

const cab68 = ['-- ProFin — atualização 0068 (CORREÇÃO: “record ref has no field faixa_por_unidade” em Unidades do serviço; reaplica a 0065 e corrige a função). Para bancos que JÁ rodaram 0067. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor. Só SQL: não precisa publicar o site de novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/68_faturamento_correcao_faixa_por_unidade.sql', cab68 + readFileSync('supabase/migrations/0068_faturamento_correcao_faixa_por_unidade.sql', 'utf8'))

const cab69 = ['-- ProFin — atualização 0069 (faturamento: indicador de quanto da conferência do mês foi feito e quanto falta). Para bancos que JÁ rodaram 0068. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/69_faturamento_conferencia_progresso.sql', cab69 + readFileSync('supabase/migrations/0069_faturamento_conferencia_progresso.sql', 'utf8'))

const cab70 = ['-- ProFin — atualização 0070 (faturamento: vínculos do cálculo com Faturamento do mês, Contratos anuais, Renovações e Descontos/isenções; painel único do ciclo). Para bancos que JÁ rodaram 0069. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/70_faturamento_vinculos_modulos.sql', cab70 + readFileSync('supabase/migrations/0070_faturamento_vinculos_modulos.sql', 'utf8'))

const cab71 = ['-- ProFin — atualização 0071 (faturamento: reajuste da renovação, lançado automático, justificar alertas de vínculo e Análise de faturamento ligada ao contrato). Para bancos que JÁ rodaram 0070. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/71_faturamento_vinculos_acoes.sql', cab71 + readFileSync('supabase/migrations/0071_faturamento_vinculos_acoes.sql', 'utf8'))

const cab72 = ['-- ProFin — atualização 0072 (faturamento: a primeira faixa pode ser valor fixo até X placas OU valor por placa até X placas). Para bancos que JÁ rodaram 0071. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/72_faturamento_faixa1_por_placa.sql', cab72 + readFileSync('supabase/migrations/0072_faturamento_faixa1_por_placa.sql', 'utf8'))

// Conferência do que está aplicado no banco (68 → 72): devolve uma linha por item com OK ou FALTA e o script que o cria
writeFileSync('supabase/deploy/verificar_68_72.sql', [
  "-- ProFin — o que da série 65 → 72 já está no banco. Rode e olhe a coluna situacao: FALTA = rode o script indicado (ou o pacote 68_a_72_juntos.sql).",
  "select item, case when ok then 'OK' else 'FALTA' end as situacao, arquivo",
  "  from (values",
  "    ('coluna fat_itens.faixa_por_unidade', exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'fat_itens' and column_name = 'faixa_por_unidade'), '65 ou 68'),",
  "    ('tabela fat_contrato_projeto (tipo do contrato)', to_regclass('public.fat_contrato_projeto') is not null, '67'),",
  "    ('função fat_itens_excluir', to_regprocedure('public.fat_itens_excluir(jsonb)') is not null, '67'),",
  "    ('função fat_servico_unidades_definir', to_regprocedure('public.fat_servico_unidades_definir(text,text,jsonb,text)') is not null, '66 e 68'),",
  "    ('função fn_fat_conferencia_progresso', to_regprocedure('public.fn_fat_conferencia_progresso(date)') is not null, '69'),",
  "    ('função fn_fat_painel', to_regprocedure('public.fn_fat_painel(date)') is not null, '70'),",
  "    ('função fn_fat_vinculos', to_regprocedure('public.fn_fat_vinculos(date)') is not null, '70'),",
  "    ('função fat_aplicar_concessao', to_regprocedure('public.fat_aplicar_concessao(bigint,text)') is not null, '70'),",
  "    ('fn_fat_vinculos com as colunas do 71', coalesce(pg_get_function_result(to_regprocedure('public.fn_fat_vinculos(date)')) like '%lancado_sugerido%', false), '71'),",
  "    ('função fat_aplicar_reajuste', to_regprocedure('public.fat_aplicar_reajuste(text,date,boolean)') is not null, '71'),",
  "    ('função fat_marcar_lancados_automatico', to_regprocedure('public.fat_marcar_lancados_automatico(date)') is not null, '71'),",
  "    ('função fat_vinculo_revisar', to_regprocedure('public.fat_vinculo_revisar(date,text,text,text,text)') is not null, '71'),",
  "    ('tabela fat_reajustes_aplicados', to_regclass('public.fat_reajustes_aplicados') is not null, '71'),",
  "    ('tabela fat_vinculo_revisoes', to_regclass('public.fat_vinculo_revisoes') is not null, '71'),",
  "    ('coluna fat_itens.faixa1_por_placa (primeira faixa por placa)', exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'fat_itens' and column_name = 'faixa1_por_placa'), '72'),",
  "    ('função fat_preco com 18 argumentos', exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = 'fat_preco' and p.pronargs = 18), '72')",
  "  ) t (item, ok, arquivo)",
  " order by ok, arquivo, item;",
  ""
].join(String.fromCharCode(10)))

// Pacote único para quem ficou com algum script pelo caminho (todos são repetíveis): 68 → 72, na ordem certa, numa execução só
const cab73 = ['-- ProFin — atualização 0073 (faturamento: contrato conferido/lançado não é recalculado). Para bancos que JÁ rodaram 0072. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/73_faturamento_conferido_travado.sql', cab73 + readFileSync('supabase/migrations/0073_faturamento_conferido_travado.sql', 'utf8'))
const cab74 = ['-- ProFin — atualização 0074 (faturamento: os kits são do contrato — vários valores, quantidade total e kits isentos). Para bancos que JÁ rodaram 0073. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/74_faturamento_kits_do_contrato.sql', cab74 + readFileSync('supabase/migrations/0074_faturamento_kits_do_contrato.sql', 'utf8'))
const cab75 = ['-- ProFin — atualização 0075 (faturamento: PLACA-FIXO com preço em uma unidade só). Para bancos que JÁ rodaram 0074. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/75_faturamento_placa_fixo_soma.sql', cab75 + readFileSync('supabase/migrations/0075_faturamento_placa_fixo_soma.sql', 'utf8'))
const cab76 = ['-- ProFin — atualização 0076 (faturamento: a alteração em massa do serviço PLACA-FIXO grava o preço em todas as unidades). Para bancos que JÁ rodaram 0075. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/76_faturamento_alteracao_massa_preco.sql', cab76 + readFileSync('supabase/migrations/0076_faturamento_alteracao_massa_preco.sql', 'utf8'))
const cab77 = ['-- ProFin — atualização 0077 (faturamento: justificar/ignorar os alertas de vínculo em massa; “lançado sem título” e “crítica na análise” só depois que o faturamento do mês começa). Para bancos que JÁ rodaram 0076. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/77_faturamento_vinculos_em_massa.sql', cab77 + readFileSync('supabase/migrations/0077_faturamento_vinculos_em_massa.sql', 'utf8'))
const cab78 = ['-- ProFin — atualização 0078 (faturamento: quantidade de cadastros de multas por contrato). Para bancos que JÁ rodaram 0077. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/78_faturamento_multas_por_contrato.sql', cab78 + readFileSync('supabase/migrations/0078_faturamento_multas_por_contrato.sql', 'utf8'))
const cab79 = ['-- ProFin — atualização 0079 (faturamento: item PLACA-FIXO com faixas é tratado como PLACA-FAIXA). Para bancos que JÁ rodaram 0078. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/79_faturamento_faixa_no_placa_fixo.sql', cab79 + readFileSync('supabase/migrations/0079_faturamento_faixa_no_placa_fixo.sql', 'utf8'))
const cab80 = ['-- ProFin — atualização 0080 (faturamento: avaliar e normalizar o modo de cobrança pelos valores cadastrados). Para bancos que JÁ rodaram 0079. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/80_faturamento_modos_normalizar.sql', cab80 + readFileSync('supabase/migrations/0080_faturamento_modos_normalizar.sql', 'utf8'))
const cab81 = ['-- ProFin — atualização 0081 (contratos e serviços: cadastro do contrato sem unidades, lista de todos os contratos e ficha completa). Para bancos que JÁ rodaram 0080. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/81_contratos_cadastro.sql', cab81 + readFileSync('supabase/migrations/0081_contratos_cadastro.sql', 'utf8'))
const cab82 = ['-- ProFin — atualização 0082 (contratos: histórico do status importação × manual e exclusão com dupla validação). Para bancos que JÁ rodaram 0081. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/82_contratos_status_exclusao.sql', cab82 + readFileSync('supabase/migrations/0082_contratos_status_exclusao.sql', 'utf8'))
const cab83 = ['-- ProFin — atualização 0083 (valor fixo: uma vez no contrato ou em cada unidade). Para bancos que JÁ rodaram 0082. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/83_faturamento_valor_fixo_uma_vez.sql', cab83 + readFileSync('supabase/migrations/0083_faturamento_valor_fixo_uma_vez.sql', 'utf8'))
const cab84 = ['-- ProFin — atualização 0084 (contratos: linhas dos contratos e serviços no formato do modelo de importação do Omie). Para bancos que JÁ rodaram 0083. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/84_contratos_omie_linhas.sql', cab84 + readFileSync('supabase/migrations/0084_contratos_omie_linhas.sql', 'utf8'))
const cab85 = ['-- ProFin — atualização 0085 (cálculo de faturamento: suspensos validados, cancelamento/retenção, orientação da Validação e gatilhos da análise). Para bancos que JÁ rodaram 0084. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/85_faturamento_suspensos_cancelamento.sql', cab85 + readFileSync('supabase/migrations/0085_faturamento_suspensos_cancelamento.sql', 'utf8'))
const cab86 = ['-- ProFin — atualização 0086 (faturamento: vínculos já estabelecidos valem de qualquer situação do contrato; o contrato das unidades é o código do Omie da empresa). Para bancos que JÁ rodaram 0085. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/86_faturamento_vinculos_empresa_qualquer_situacao.sql', cab86 + readFileSync('supabase/migrations/0086_faturamento_vinculos_empresa_qualquer_situacao.sql', 'utf8'))
const cab87 = ['-- ProFin — atualização 0087 (corrige a importação da planilha de vínculos: o Supabase recusava DELETE sem WHERE). Para bancos que JÁ rodaram 0086. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/87_faturamento_planilha_vinculos_where.sql', cab87 + readFileSync('supabase/migrations/0087_faturamento_planilha_vinculos_where.sql', 'utf8'))
const cab88 = ['-- ProFin — atualização 0088 (faturamento: unidade nova já ligada a contrato cancelado ou concluída sem contrato deixa de ser alerta). Para bancos que JÁ rodaram 0087. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/88_faturamento_unidades_novas_ja_resolvidas.sql', cab88 + readFileSync('supabase/migrations/0088_faturamento_unidades_novas_ja_resolvidas.sql', 'utf8'))
const cab89 = ['-- ProFin — atualização 0089 (faturamento: unidade de POC ou de uso interno não precisa de vínculo com contrato). Para bancos que JÁ rodaram 0088. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/89_faturamento_poc_interna_sem_vinculo.sql', cab89 + readFileSync('supabase/migrations/0089_faturamento_poc_interna_sem_vinculo.sql', 'utf8'))
const cab90 = ['-- ProFin — atualização 0090 (faturamento: cadastrar as unidades vinculadas nos serviços que o contrato já tem; sem contrato = sem serviço). Para bancos que JÁ rodaram 0089. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/90_faturamento_servicos_do_contrato_nas_unidades.sql', cab90 + readFileSync('supabase/migrations/0090_faturamento_servicos_do_contrato_nas_unidades.sql', 'utf8'))
const cab91 = ['-- ProFin — atualização 0091 (faturamento: vale só o modo de cobrança selecionado; valores preenchidos em outros campos são ignorados). Para bancos que JÁ rodaram 0090. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/91_faturamento_so_o_modo_selecionado.sql', cab91 + readFileSync('supabase/migrations/0091_faturamento_so_o_modo_selecionado.sql', 'utf8'))
const cab92 = ['-- ProFin — atualização 0092 (faturamento: unidade marcada como POC, teste interno ou apoio no Opslog não é cobrada e deixa de ser alerta). Para bancos que JÁ rodaram 0091. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/92_faturamento_poc_interna_nao_cobra.sql', cab92 + readFileSync('supabase/migrations/0092_faturamento_poc_interna_nao_cobra.sql', 'utf8'))
const cab93 = ['-- ProFin — atualização 0093 (contratos anuais puxados sozinhos dos contratos e serviços). Para bancos que JÁ rodaram 0092. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/93_anuais_automaticos.sql', cab93 + readFileSync('supabase/migrations/0093_anuais_automaticos.sql', 'utf8'))
const cab94 = ['-- ProFin — atualização 0094 (faturamento: contrato anual fora do mês de faturamento não entra no cálculo mensal). Para bancos que JÁ rodaram 0093. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/94_faturamento_anual_fora_do_mes.sql', cab94 + readFileSync('supabase/migrations/0094_faturamento_anual_fora_do_mes.sql', 'utf8'))
const cab95 = ['-- ProFin — atualização 0095 (faturamento: contrato cancelado no Omie não fatura). Para bancos que JÁ rodaram 0094. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/95_faturamento_contrato_cancelado_nao_fatura.sql', cab95 + readFileSync('supabase/migrations/0095_faturamento_contrato_cancelado_nao_fatura.sql', 'utf8'))
const cab96 = ['-- ProFin — atualização 0096 (contratos anuais: valor da placa herdado, placas adicionais do período e previsão de faturamento). Para bancos que JÁ rodaram 0095. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/96_anuais_adicional_previsao.sql', cab96 + readFileSync('supabase/migrations/0096_anuais_adicional_previsao.sql', 'utf8'))
const cab97 = ['-- ProFin — atualização 0097 (faturamento: suspenso confirmado como cancelado sai da conferência neste e nos próximos períodos). Para bancos que JÁ rodaram 0096. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/97_faturamento_cancelamento_confirmado_herdado.sql', cab97 + readFileSync('supabase/migrations/0097_faturamento_cancelamento_confirmado_herdado.sql', 'utf8'))
const cab98 = ['-- ProFin — atualização 0098 (faturamento: unidade = uso + ativa/inativa; contrato = ativo/suspenso/cancelado; serviço só ativo ou inativo). Para bancos que JÁ rodaram 0097. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/98_faturamento_estados_unidade_contrato_servico.sql', cab98 + readFileSync('supabase/migrations/0098_faturamento_estados_unidade_contrato_servico.sql', 'utf8'))
const cab99 = ['-- ProFin — atualização 0099 (faturamento: unidade ativa fora do consolidado é só sem placas, não alerta). Para bancos que JÁ rodaram 0098. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_a_faturamento_ativo_sem_placas_nao_e_alerta.sql', cab99 + readFileSync('supabase/migrations/0099_faturamento_ativo_sem_placas_nao_e_alerta.sql', 'utf8'))
const cab100 = ['-- ProFin — atualização 0100 (faturamento: contrato anual fora do mês de faturamento fica conferido e lançado, valor R$ 0,00). Para bancos que JÁ rodaram 0099. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_b_faturamento_anual_fora_do_mes_conferido.sql', cab100 + readFileSync('supabase/migrations/0100_faturamento_anual_fora_do_mes_conferido.sql', 'utf8'))
const cab101 = ['-- ProFin — atualização 0101 (faturamento: contrato Projeto 30- tem valor fixo e não precisa de validação). Para bancos que JÁ rodaram 0100. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_c_faturamento_projeto30_valor_fixo.sql', cab101 + readFileSync('supabase/migrations/0101_faturamento_projeto30_valor_fixo.sql', 'utf8'))
const cab102 = ['-- ProFin — atualização 0102 (contratos de Validação: valor manual geral e específico, e observação de como validar). Para bancos que JÁ rodaram 0101. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_d_validacao_valor_geral_e_orientacao.sql', cab102 + readFileSync('supabase/migrations/0102_validacao_valor_geral_e_orientacao.sql', 'utf8'))
const cab103 = ['-- ProFin — atualização 0103 (faturamento: Projeto 30- na etapa Constantes). Para bancos que JÁ rodaram 0102. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_e_faturamento_projeto30_etapa_constantes.sql', cab103 + readFileSync('supabase/migrations/0103_faturamento_projeto30_etapa_constantes.sql', 'utf8'))
const cab104 = ['-- ProFin — atualização 0104 (contratos de Validação: valor manual por serviço). Para bancos que JÁ rodaram 0103. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_f_validacao_valor_por_servico.sql', cab104 + readFileSync('supabase/migrations/0104_validacao_valor_por_servico.sql', 'utf8'))
const cab105 = ['-- ProFin — atualização 0105 (faturamento: Controle de Jornada tem como base a quantidade de colaboradores do consolidado). Para bancos que JÁ rodaram 0104. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_g_faturamento_jornada_por_colaborador.sql', cab105 + readFileSync('supabase/migrations/0105_faturamento_jornada_por_colaborador.sql', 'utf8'))
const cab106 = ['-- ProFin — atualização 0106 (descontos e isenções: escolher os módulos e deixar o faturamento pendente enquanto o desconto aprovado não for aplicado). Para bancos que JÁ rodaram 0105. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_h_descontos_modulos_e_pendencia.sql', cab106 + readFileSync('supabase/migrations/0106_descontos_modulos_e_pendencia.sql', 'utf8'))
const cab107 = ['-- ProFin — atualização 0107 (concessões: o administrador também aprova na etapa da Diretoria). Para bancos que JÁ rodaram 0106. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_i_concessao_admin_aprova_diretoria.sql', cab107 + readFileSync('supabase/migrations/0107_concessao_admin_aprova_diretoria.sql', 'utf8'))
const cab108 = ['-- ProFin — atualização 0108 (painel: cancelamentos solicitados e valores que deixamos de ganhar, mês a mês). Para bancos que JÁ rodaram 0107. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_j_cancelamentos_mensal.sql', cab108 + readFileSync('supabase/migrations/0108_cancelamentos_mensal.sql', 'utf8'))
const cab109 = ['-- ProFin — atualização 0109 (descontos: encerrar o desconto que ficou nos itens depois que a concessão acabou). Para bancos que JÁ rodaram 0108. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_k_encerrar_desconto_vencido.sql', cab109 + readFileSync('supabase/migrations/0109_encerrar_desconto_vencido.sql', 'utf8'))
const cab110 = ['-- ProFin — atualização 0110 (concessões: retomar a concessão que acabou). Para bancos que JÁ rodaram 0109. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_l_retomar_concessao.sql', cab110 + readFileSync('supabase/migrations/0110_retomar_concessao.sql', 'utf8'))
const cab111 = ['-- ProFin — atualização 0111 (concessões: Bloco C · novo contrato, negociação comercial, vinculado à origem Comercial). Para bancos que JÁ rodaram 0110. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_m_concessao_bloco_c_novo_contrato.sql', cab111 + readFileSync('supabase/migrations/0111_concessao_bloco_c_novo_contrato.sql', 'utf8'))
const cab112 = ['-- ProFin — atualização 0112 (faturamento: ajuste antigo não sobrepõe o cálculo de linha calculada; corrige serviço com R$ 0,00 que não atualizava). Para bancos que JÁ rodaram 0111. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_n_faturamento_ajuste_so_em_linha_manual.sql', cab112 + readFileSync('supabase/migrations/0112_faturamento_ajuste_so_em_linha_manual.sql', 'utf8'))
const cab113 = ['-- ProFin — atualização 0113 (medições de placas por cliente: importar o relatório de placas do Opslog e exportar a medição de cada empresa). Para bancos que JÁ rodaram 0112. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_o_medicao_placas.sql', cab113 + readFileSync('supabase/migrations/0113_medicao_placas.sql', 'utf8'))
const cab114 = ['-- ProFin — atualização 0114 (medições: extrato de valores junto da medição de placas). Para bancos que JÁ rodaram 0113. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_p_medicao_extrato.sql', cab114 + readFileSync('supabase/migrations/0114_medicao_extrato.sql', 'utf8'))
const cab115 = ['-- ProFin — atualização 0115 (medições: o extrato considera os aferidores (kits do contrato) e os valores por contrato). Para bancos que JÁ rodaram 0114. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_q_medicao_extrato_contratos.sql', cab115 + readFileSync('supabase/migrations/0115_medicao_extrato_contratos.sql', 'utf8'))
const cab116 = ['-- ProFin — atualização 0116 (contratos: envio ao Omie, itens a validar e lançamento dos clientes e serviços do relatório Contratos por Serviço do Omie). Para bancos que JÁ rodaram 0115. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_r_contratos_omie_envio_e_validar.sql', cab116 + readFileSync('supabase/migrations/0116_contratos_omie_envio_e_validar.sql', 'utf8'))
const cab117 = ['-- ProFin — atualização 0117 (controle de versão do banco, tempo do cálculo, integridade dos vínculos e baixa dos apontamentos do contrato). Para bancos que JÁ rodaram 0116. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_s_versao_integridade_apontamentos.sql', cab117 + readFileSync('supabase/migrations/0117_versao_banco_integridade_apontamentos.sql', 'utf8'))
const cab118 = ['-- ProFin — atualização 0118 (cálculo: a lista de serviços do contrato mostra também os serviços que estão só no cadastro do contrato). Para bancos que JÁ rodaram 0117. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_t_servicos_do_modelo_na_lista_do_calculo.sql', cab118 + readFileSync('supabase/migrations/0118_servicos_do_modelo_na_lista_do_calculo.sql', 'utf8'))
const cab119 = ['-- ProFin — atualização 0119 (o serviço do cadastro do contrato, ainda sem unidades, entra no valor do contrato pelo valor do cadastro). Para bancos que JÁ rodaram 0118. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_u_servico_do_cadastro_entra_no_valor.sql', cab119 + readFileSync('supabase/migrations/0119_servico_do_cadastro_entra_no_valor.sql', 'utf8'))
const cab120 = ['-- ProFin — atualização 0120 (o desconto é do contrato: vai para os serviços do contrato, com ou sem unidades). Para bancos que JÁ rodaram 0119. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_v_desconto_e_do_contrato.sql', cab120 + readFileSync('supabase/migrations/0120_desconto_e_do_contrato.sql', 'utf8'))
const cab121 = ['-- ProFin — atualização 0121 (fechar o mês anterior depois que o mês virou). Para bancos que JÁ rodaram 0120. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_w_fechar_o_mes_anterior.sql', cab121 + readFileSync('supabase/migrations/0121_fechar_o_mes_anterior.sql', 'utf8'))
const cab122 = ['-- ProFin — atualização 0122 (motivo da base de inadimplência editável). Para bancos que JÁ rodaram 0121. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_x_motivo_base_inadimplencia_editavel.sql', cab122 + readFileSync('supabase/migrations/0122_motivo_base_inadimplencia_editavel.sql', 'utf8'))
const cab123 = ['-- ProFin — atualização 0123 (correções da auditoria do fechamento: RJ por cliente, perdas, regra do vencido e atualização do mês fechado). Para bancos que JÁ rodaram 0122. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_y_auditoria_fechamento.sql', cab123 + readFileSync('supabase/migrations/0123_auditoria_fechamento.sql', 'utf8'))
const cab124 = ['-- ProFin — atualização 0124 + 0125 (restaura as funções do fechamento e permite tirar dos anuais o contrato que passou a mensal). Para bancos que JÁ rodaram 0123. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_z_restaura_fechamento_e_anuais.sql', cab124 + readFileSync('supabase/migrations/0124_restaura_funcoes_fechamento.sql', 'utf8') + String.fromCharCode(10) + readFileSync('supabase/migrations/0125_contrato_deixa_de_ser_anual.sql', 'utf8'))
const cab126 = ['-- ProFin — atualização 0126 (painel de descontos e isenções: o que pedimos e o que deixamos de ganhar, a partir das Concessões). Para bancos que JÁ rodaram 0125. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_za_descontos_e_isencoes_no_painel.sql', cab126 + readFileSync('supabase/migrations/0126_descontos_isencoes_mensal.sql', 'utf8'))
const cab127 = ['-- ProFin — atualização 0127 (Cartório: escolhe o título certo quando o número da NF se repete). Para bancos que JÁ rodaram 0126. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zb_cartorio_titulo_certo_da_nf.sql', cab127 + readFileSync('supabase/migrations/0127_cartorio_titulo_certo_da_nf.sql', 'utf8'))
const cab128 = ['-- ProFin — atualização 0128 (Cartório: corrige a lentidão da 0127, que deixava a tela em branco). Para bancos que JÁ rodaram 0127. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zc_cartorio_junta_nf_com_indice.sql', cab128 + readFileSync('supabase/migrations/0128_cartorio_junta_nf_com_indice.sql', 'utf8'))
const cab129 = ['-- ProFin — atualização 0129 a 0131 (contratos assinados: início da cobrança do serviço, aditivos, implantação, indicações de condutor, juros, marcos da régua, multa de fidelidade e aviso de reajuste). Para bancos que JÁ rodaram 0128. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
const cab132 = ['-- ProFin — atualização 0132 (Fechamento contábil: NFS-e e NF-e do Omie, valores informados, totais do faturamento, PDD, perdas e multas recebidas). Para bancos que JÁ rodaram 0131. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
const cab133 = ['-- ProFin — atualização 0133 (Fechamento contábil: produtos só de venda e NFS-e acrescentada à mão). Para bancos que JÁ rodaram 0132. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zf_fechamento_contabil_ajustes.sql', cab133 + readFileSync('supabase/migrations/0133_fechamento_contabil_produtos_e_nota_manual.sql', 'utf8'))
const cab135 = ['-- ProFin — atualização 0135 (Apuração de impostos: ISS, ICMS/DIFAL, PIS e COFINS). Para bancos que JÁ rodaram 0132 e 0133. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zh_apuracao_impostos.sql', cab135 + readFileSync('supabase/migrations/0135_apuracao_impostos.sql', 'utf8'))
const cab136 = ['-- ProFin — atualização 0136 (Performance de clientes novos: dados da exportação completa em 8 abas). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zi_performance_exportacao_completa.sql', cab136 + readFileSync('supabase/migrations/0136_performance_exportacao_completa.sql', 'utf8'))
const cab137 = ['-- ProFin — atualização 0137 (Lançar os serviços do relatório Contratos por Serviço do Omie nos contratos, por número do contrato). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zj_servicos_omie_por_contrato.sql', cab137 + readFileSync('supabase/migrations/0137_servicos_omie_por_contrato.sql', 'utf8'))
const cab141 = ['-- ProFin — atualização 0141 (Renovação de contratos: vale só o prazo inicial; vigências seguintes são prorrogação). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zn_renovacao_so_prazo_inicial.sql', cab141 + readFileSync('supabase/migrations/0141_renovacao_so_prazo_inicial.sql', 'utf8'))
const cab142 = ['-- ProFin — atualização 0142 (Cadastro da empresa no layout de clientes do Omie). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zo_empresa_cadastro_omie.sql', cab142 + readFileSync('supabase/migrations/0142_empresa_cadastro_omie.sql', 'utf8'))
const cab143 = ['-- ProFin — atualização 0143 (Preencher o cadastro das empresas com a exportação Clientes e Fornecedores do Omie). Para bancos que JÁ rodaram 0142. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zp_empresas_importar_cadastro_omie.sql', cab143 + readFileSync('supabase/migrations/0143_empresas_importar_cadastro_omie.sql', 'utf8'))
const cab144 = ['-- ProFin — atualização 0144 (Cancelar serviços do contrato e reativar). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zq_contrato_servico_cancelar.sql', cab144 + readFileSync('supabase/migrations/0144_contrato_servico_cancelar.sql', 'utf8'))
const cab145 = ['-- ProFin — atualização 0145 (Fidelidade só nos primeiros 12 meses de contrato). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zr_fidelidade_so_nos_primeiros_12_meses.sql', cab145 + readFileSync('supabase/migrations/0145_fidelidade_so_nos_primeiros_12_meses.sql', 'utf8'))
const cab146 = ['-- ProFin — atualização 0146 (Contrato: datas de renovação e de reajuste; padrões do Omie por contrato e serviço). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zs_contrato_datas_e_padroes_omie.sql', cab146 + readFileSync('supabase/migrations/0146_contrato_datas_e_padroes_omie.sql', 'utf8'))
const cab147 = ['-- ProFin — atualização 0147 (Padrões do Omie por serviço: implantação e outros serviços com dados fiscais diferentes). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zt_omie_padroes_por_servico.sql', cab147 + readFileSync('supabase/migrations/0147_omie_padroes_por_servico.sql', 'utf8'))
const cab148 = ['-- ProFin — atualização 0148 (Registro dos envios ao Omie: planilha só com o que mudou). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zu_registro_de_envios_ao_omie.sql', cab148 + readFileSync('supabase/migrations/0148_registro_de_envios_ao_omie.sql', 'utf8'))
const cab138 = ['-- ProFin — atualização 0138 (Totais das telas calculados no banco: Pipeline, Cartório, Perdas e Score). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zk_totais_fonte_unica.sql', cab138 + readFileSync('supabase/migrations/0138_totais_fonte_unica.sql', 'utf8'))
const cab139 = ['-- ProFin — atualização 0139 (Enviar notas protestadas à assessoria de cobrança, pela aba Notas fiscais). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zl_enviar_assessoria.sql', cab139 + readFileSync('supabase/migrations/0139_enviar_assessoria.sql', 'utf8'))
const cab140 = ['-- ProFin — atualização 0140 (Cartório e assessoria também para título sem nota fiscal, ex.: multas). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo. Cria uma coluna calculada em titulos (reescreve a tabela; leva alguns segundos).', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zm_cartorio_titulo_sem_nf.sql', cab140 + readFileSync('supabase/migrations/0140_cartorio_titulo_sem_nf.sql', 'utf8'))
writeFileSync('supabase/deploy/99_ze_fechamento_contabil.sql', cab132 + readFileSync('supabase/migrations/0132_fechamento_contabil.sql', 'utf8'))
writeFileSync('supabase/deploy/99_zd_contratos_assinados.sql', cab129 + ['0129_inicio_cobranca_do_servico', '0130_aditivos_implantacao_indicacoes', '0131_juros_marcos_fidelidade_reajuste'].map((n) => readFileSync('supabase/migrations/' + n + '.sql', 'utf8')).join(String.fromCharCode(10)))
const juntos = ['68_faturamento_correcao_faixa_por_unidade.sql', '69_faturamento_conferencia_progresso.sql', '70_faturamento_vinculos_modulos.sql', '71_faturamento_vinculos_acoes.sql', '72_faturamento_faixa1_por_placa.sql']
writeFileSync('supabase/deploy/68_a_72_juntos.sql', ['-- ProFin — pacote 68 → 72 em UMA execução (cada parte é repetível). Use quando algum dos scripts 68, 69, 70, 71 ou 72 não tiver ficado aplicado: ele refaz tudo na ordem certa.', '-- Se der erro, a mensagem diz qual objeto faltou; se rodar até o fim, o banco está completo. Depois rode supabase/deploy/verificar_68_72.sql para conferir.', '', ''].join(String.fromCharCode(10)) + juntos.map((f) => '-- ═══ ' + f + ' ═══' + String.fromCharCode(10) + readFileSync('supabase/deploy/' + f, 'utf8')).join(String.fromCharCode(10)))

// 2) dados de demonstração para o Supabase
let seed = readFileSync('supabase/demo/10_seed_demo.sql', 'utf8')
const ini = seed.indexOf('-- Usuários de demonstração')
const fim = seed.indexOf('do $seed$')
if (ini < 0 || fim < 0) throw new Error('seed: marcadores de usuários não encontrados')
seed = seed.slice(0, ini) + seed.slice(fim)
// Responsáveis = usuários reais que já entraram (profiles). Funções temporárias evitam deixar rastro no banco.
const USUARIOS = /demo_users\s+uuid\[\]\s*:=\s*array\[[^\]]*\]::uuid\[\];/g
if (!USUARIOS.test(seed)) throw new Error('seed: declaração demo_users não encontrada')
seed = seed.replace(USUARIOS, "demo_users uuid[] := coalesce((select array_agg(id order by created_at) from (select id, created_at from public.profiles where ativo order by created_at limit 3) p), '{}'::uuid[]);")
seed = seed.replaceAll("demo_users[1 + floor(random() * 2)::int]::text", "coalesce(demo_users[1 + floor(random() * 2)::int]::text, '')")
const cab = `-- ProFin — DADOS FICTÍCIOS de demonstração (Supabase).
-- Rode UMA vez, em um banco SEM dados reais, depois de ter entrado uma vez com o Google
-- (os responsáveis pelas cobranças são os primeiros usuários cadastrados).
-- Tudo é gerado relativo à data de hoje. Para apagar depois: 90_limpar_dados.sql.

do $guarda$ begin
  if exists (select 1 from public.titulos limit 1) then
    raise exception 'O banco já tem títulos. Este arquivo é só para demonstração em banco vazio.';
  end if;
  if not exists (select 1 from public.profiles) then
    raise exception 'Entre uma vez no ProFin com o Google antes de carregar a demonstração.';
  end if;
end $guarda$;

`
writeFileSync('supabase/deploy/10_dados_demonstracao.sql', cab + seed)

// 3) limpar
writeFileSync('supabase/deploy/90_limpar_dados.sql', `-- ProFin — apaga TODOS os dados de negócio (demonstração ou carga errada).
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
`)
// Toda atualização termina mandando a API do Supabase recarregar o cache de funções (sem isso, função nova pode dar “Could not find the function … in the schema cache”)
for (const f of readdirSync('supabase/deploy').filter((x) => /^(3[8-9]|[4-9][0-9])_.*\.sql$/.test(x) && !/^(90|99)_/.test(x) && !x.includes('dados_demonstracao'))) {
  const t = readFileSync('supabase/deploy/' + f, 'utf8')
  if (!t.includes('notify pgrst')) writeFileSync('supabase/deploy/' + f, t.replace(/\s*$/, '\n') + "\nnotify pgrst, 'reload schema';\n")
}
console.log(`deploy: ${files.length} migrations · dados de demonstração · limpeza`)
const cab149 = ['-- ProFin — atualização 0149 (Ficha única da empresa + contratos: cobrança, risco, performance, churn, descontos e datas num só lugar). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zv_empresa_ficha_unica.sql', cab149 + readFileSync('supabase/migrations/0149_empresa_ficha_unica.sql', 'utf8'))
const cab150 = ['-- ProFin — atualização 0150 (Alertas e ciclos de renovação pelas datas do contrato: fim de prazo, aviso e próximo reajuste). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zw_alertas_renovacao_pelas_datas.sql', cab150 + readFileSync('supabase/migrations/0150_alertas_renovacao_pelas_datas_do_contrato.sql', 'utf8'))
const cab151 = ['-- ProFin — atualização 0151 (O relatório do Omie não traz de volta o serviço cancelado no contrato). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zx_importar_servicos_respeita_cancelados.sql', cab151 + readFileSync('supabase/migrations/0151_importar_servicos_respeita_cancelados.sql', 'utf8'))
const cab152 = ['-- ProFin — atualização 0152 (Índice, tipo de renovação e pagamento informados no contrato chegam ao ciclo de renovação em aberto). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zy_perfil_renovacao_chega_ao_ciclo.sql', cab152 + readFileSync('supabase/migrations/0152_perfil_renovacao_chega_ao_ciclo.sql', 'utf8'))
const cab153 = ['-- ProFin — atualização 0153 (Dispensar o cadastro de empresa: sem contrato, uso interno). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zz_dispensar_cadastro_de_empresa.sql', cab153 + readFileSync('supabase/migrations/0153_dispensar_cadastro_de_empresa.sql', 'utf8'))
const cab154 = ['-- ProFin — atualização 0154 (Projeto no Omie do contrato a partir da planilha de Contratos e Serviços importada). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zza_projeto_do_contrato_pela_planilha.sql', cab154 + readFileSync('supabase/migrations/0154_projeto_do_contrato_pela_planilha.sql', 'utf8'))
const cab155 = ['-- ProFin — atualização 0155 (Novo projeto no Omie: Cartão de Crédito). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzb_projeto_cartao_de_credito.sql', cab155 + readFileSync('supabase/migrations/0155_projeto_cartao_de_credito.sql', 'utf8'))
const cab156 = ['-- ProFin — atualização 0156 (Faturamento fechado não pode ser editado de novo no mês; novos motivos na Análise de faturamento). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzc_fechamento_do_faturamento_trava_o_mes.sql', cab156 + readFileSync('supabase/migrations/0156_fechamento_do_faturamento_trava_o_mes.sql', 'utf8'))
const cab157 = ['-- ProFin — atualização 0157 (Serviços do contrato a completar: faixa de placa sem valor, valor fixo zerado, itens para validar). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzd_servicos_a_completar.sql', cab157 + readFileSync('supabase/migrations/0157_servicos_a_completar.sql', 'utf8'))
const cab158 = ['-- ProFin — atualização 0158 (Resolver o mês do faturamento: fila de contratos e de unidades novas, desconto sempre revisado). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zze_resolver_o_mes_do_faturamento.sql', cab158 + readFileSync('supabase/migrations/0158_resolver_o_mes_do_faturamento.sql', 'utf8'))
const cab159 = ['-- ProFin — atualização 0159 (Primeiro faturamento do serviço obrigatório nos contratos novos). Rode DEPOIS da 0157. Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzf_primeiro_faturamento_do_servico.sql', cab159 + readFileSync('supabase/migrations/0159_primeiro_faturamento_do_servico_obrigatorio.sql', 'utf8'))
const cab160 = ['-- ProFin — atualização 0160 (Implantação como faturamento separado, por evento e lançado com OS no Omie; padrão fiscal do SRV00010). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzg_implantacao_por_os.sql', cab160 + readFileSync('supabase/migrations/0160_implantacao_faturamento_separado_por_os.sql', 'utf8'))

const cab161 = ['-- ProFin — atualização 0161 (etapa própria do Cartão de Crédito no cálculo do faturamento e justificativa dos contratos não renovados). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzh_etapa_cartao_e_nao_renovados.sql', cab161 + readFileSync('supabase/migrations/0161_etapa_cartao_e_nao_renovados_justificados.sql', 'utf8'))

const cab162 = ['-- ProFin — atualização 0162 (Alertas de prazo da renovação sem contrato novo e sem renovação antiga já prorrogada). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzi_alertas_prazo_sem_novo_nem_prorrogado.sql', cab162 + readFileSync('supabase/migrations/0162_alertas_prazo_sem_contrato_novo_nem_prorrogado.sql', 'utf8'))

const cab163 = ['-- ProFin — atualização 0163 (Resolver o mês: só a unidade sem contrato vinculado entra na fila). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzk_resolver_mes_so_unidade_sem_contrato.sql', cab163 + readFileSync('supabase/migrations/0163_resolver_mes_so_unidade_sem_contrato.sql', 'utf8'))

const cab164 = ['-- ProFin — atualização 0164 (Resolver o mês: unidade de uso interno sai da fila de unidades novas). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzl_resolver_mes_sem_unidade_de_uso_interno.sql', cab164 + readFileSync('supabase/migrations/0164_resolver_mes_sem_unidade_de_uso_interno.sql', 'utf8'))

const cab165 = ['-- ProFin — atualização 0165 (Resolver o mês: POC e unidade sem vínculo saem da fila; vínculo com contrato suspenso ou cancelado). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzm_resolver_mes_so_unidade_sem_contrato_de_fato.sql', cab165 + readFileSync('supabase/migrations/0165_resolver_mes_so_unidade_sem_contrato_de_fato.sql', 'utf8'))

const cab166 = ['-- ProFin — atualização 0166 (contratos anuais acompanham a renovação: anuidade e valor da placa adicional reajustados, e o cadastro do contrato). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzn_anuais_acompanham_renovacao.sql', cab166 + readFileSync('supabase/migrations/0166_anuais_acompanham_renovacao.sql', 'utf8'))

const cab167 = ['-- ProFin — atualização 0167 (o reajuste da renovação é aplicado sozinho nos preços do contrato, no mês da renovação). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzo_reajuste_da_renovacao_aplicado_sozinho.sql', cab167 + readFileSync('supabase/migrations/0167_reajuste_da_renovacao_aplicado_sozinho.sql', 'utf8'))

const cab168 = ['-- ProFin — atualização 0168 (o reajuste da renovação que já está nos preços do contrato é reconhecido sozinho, sem alerta nem botão). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzp_reajuste_ja_nos_precos_reconhecido.sql', cab168 + readFileSync('supabase/migrations/0168_reajuste_ja_nos_precos_reconhecido.sql', 'utf8'))

const cab169 = ['-- ProFin — atualização 0169 (o reajuste já nos preços é reconhecido também pelo estado atual do cadastro). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzq_reajuste_ja_nos_precos_pelo_estado.sql', cab169 + readFileSync('supabase/migrations/0169_reajuste_ja_nos_precos_pelo_estado.sql', 'utf8'))

const cab170 = ['-- ProFin — atualização 0170 (o cálculo do faturamento não compara mais com o valor do Omie). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzr_calculo_sem_comparar_com_omie.sql', cab170 + readFileSync('supabase/migrations/0170_calculo_sem_comparar_com_omie.sql', 'utf8'))

const cab171 = ['-- ProFin — atualização 0171 (o reajuste da renovação entra sozinho também no mês que está sendo calculado). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzs_reajuste_no_mes_em_andamento.sql', cab171 + readFileSync('supabase/migrations/0171_reajuste_no_mes_em_andamento.sql', 'utf8'))

const cab172 = ['-- ProFin — atualização 0172 (o cálculo só se compara ao que o contrato já faturou, pela Análise de faturamento). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzt_calculo_compara_so_com_o_faturado.sql', cab172 + readFileSync('supabase/migrations/0172_calculo_compara_so_com_o_faturado.sql', 'utf8'))

const cab173 = ['-- ProFin — atualização 0173 (alertas e abertura de ciclos de renovação respeitam a vigência final do cadastro do contrato). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzu_alertas_prazo_pela_vigencia_do_cadastro.sql', cab173 + readFileSync('supabase/migrations/0173_alertas_prazo_pela_vigencia_do_cadastro.sql', 'utf8'))

const cab174 = ['-- ProFin — atualização 0174 (o contrato acompanha o cálculo e a renovação: aba Atualizações, valor e vigência do contrato). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzv_contrato_acompanha_calculo_e_renovacao.sql', cab174 + readFileSync('supabase/migrations/0174_contrato_acompanha_calculo_e_renovacao.sql', 'utf8'))

const cab175 = ['-- ProFin — atualização 0175 (o apontamento "Valor ≠ Omie" deixa de existir). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzw_sem_apontamento_valor_diferente_do_omie.sql', cab175 + readFileSync('supabase/migrations/0175_sem_apontamento_valor_diferente_do_omie.sql', 'utf8'))

const cab176 = ['-- ProFin — atualização 0176 (fidelidade: só o cliente com menos de 12 meses de contrato é verificado e confirmado). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzx_fidelidade_so_cliente_com_menos_de_12_meses.sql', cab176 + readFileSync('supabase/migrations/0176_fidelidade_so_cliente_com_menos_de_12_meses.sql', 'utf8'))

const cab177 = ['-- ProFin — atualização 0177 (todo kit de aferição é kit do contrato, não da unidade). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzy_kits_de_afericao_sempre_do_contrato.sql', cab177 + readFileSync('supabase/migrations/0177_kits_de_afericao_sempre_do_contrato.sql', 'utf8'))

const cab178 = ['-- ProFin — atualização 0178 (o cálculo do faturamento segue o que está na aba Contratos anuais: valor do mês, meses e situação). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzz_calculo_segue_contratos_anuais.sql', cab178 + readFileSync('supabase/migrations/0178_calculo_segue_contratos_anuais.sql', 'utf8'))

const cab179 = ['-- ProFin — atualização 0179 (janela "Como fica no Omie": o contrato do ProFin do jeito que o Omie lança). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzza_contrato_como_omie.sql', cab179 + readFileSync('supabase/migrations/0179_contrato_como_omie.sql', 'utf8'))

const cab180 = ['-- ProFin — atualização 0180 (alerta de prazo respeita a vigência final do cadastro também no ciclo do mês atual). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzzb_alerta_prazo_respeita_vigencia_do_cadastro.sql', cab180 + readFileSync('supabase/migrations/0180_alerta_prazo_respeita_vigencia_do_cadastro.sql', 'utf8'))

const cab181 = ['-- ProFin — atualização 0181 (qualidade do cadastro na tela Integridade). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzzc_qualidade_do_cadastro.sql', cab181 + readFileSync('supabase/migrations/0181_qualidade_do_cadastro.sql', 'utf8'))

const cab182 = ['-- ProFin — atualização 0182 (fechamento por exceção: fila por impacto em R$, resolver os sem pendência de uma vez e métricas de qualidade do fechamento). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzzd_fechamento_por_excecao_e_qualidade.sql', cab182 + readFileSync('supabase/migrations/0182_fechamento_por_excecao_e_qualidade.sql', 'utf8'))

const cab183 = ['-- ProFin — atualização 0183 (Como fica no Omie: desconto embutido no valor unitário). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzze_como_omie_desconto_embutido.sql', cab183 + readFileSync('supabase/migrations/0183_como_omie_desconto_embutido.sql', 'utf8'))

const cab184 = ['-- ProFin — atualização 0184 (desvincular a empresa do Opslog de um contrato, de uma vez). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzzf_desvincular_empresa_do_contrato.sql', cab184 + readFileSync('supabase/migrations/0184_desvincular_empresa_do_contrato.sql', 'utf8'))

const cab185 = ['-- ProFin — atualização 0185 (só contam as placas de unidades operacionais e ativas: o relatório de placas marca a unidade inativa). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzzg_placas_so_de_unidades_operacionais_e_ativas.sql', cab185 + readFileSync('supabase/migrations/0185_placas_so_de_unidades_operacionais_e_ativas.sql', 'utf8'))

const cab186 = ['-- ProFin — atualização 0186 (corrige os contratos já conferidos que ainda somam placas de unidade inativa e mostra o antes e o depois). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo. A última linha executa a correção do último mês calculado e mostra o resultado.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzzh_corrigir_contratos_travados_com_unidade_inativa.sql', cab186 + readFileSync('supabase/migrations/0186_corrigir_contratos_travados_com_unidade_inativa.sql', 'utf8') + String.fromCharCode(10) + 'select public.fat_corrigir_unidades_inativas(null) as resultado;' + String.fromCharCode(10))

const cab187 = ['-- ProFin — atualização 0187 (contrato novo: tem implantação no mês? só a implantação ou também serviços?). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzzi_implantacao_do_mes_contrato_novo.sql', cab187 + readFileSync('supabase/migrations/0187_implantacao_do_mes_contrato_novo.sql', 'utf8'))

const cab188 = ['-- ProFin — atualização 0188 (desvincular uma unidade de um contrato). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzzj_desvincular_unidade_do_contrato.sql', cab188 + readFileSync('supabase/migrations/0188_desvincular_unidade_do_contrato.sql', 'utf8'))

const cab189 = ['-- ProFin — atualização 0189 (movimentação no contrato fica marcada para revisão: unidade movida, empresa ou serviço retirado, implantação). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzzk_movimentacao_do_contrato_a_revisar.sql', cab189 + readFileSync('supabase/migrations/0189_movimentacao_do_contrato_a_revisar.sql', 'utf8'))

const cab190 = ['-- ProFin — atualização 0190 (consolidado com indicações de condutor separadas em FICI e CNH Digital). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo. Depois, importe o consolidado de novo e recalcule o mês.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzzl_consolidado_indicacoes_fici_e_cnh.sql', cab190 + readFileSync('supabase/migrations/0190_consolidado_indicacoes_fici_e_cnh.sql', 'utf8'))

const cab191 = ['-- ProFin — atualização 0191 (ativar serviço nas unidades mesmo quando ele só tem itens inativos). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzzm_ativar_servico_so_inativo.sql', cab191 + readFileSync('supabase/migrations/0191_ativar_servico_so_inativo.sql', 'utf8'))

const cab192 = ['-- ProFin — atualização 0192 (recálculo automático depois de mudança na regra de cálculo + fila do que impede de fechar o mês). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzzn_recalculo_automatico_e_fila_do_fechamento.sql', cab192 + readFileSync('supabase/migrations/0192_recalculo_automatico_e_fila_do_fechamento.sql', 'utf8'))

const cab193 = ['-- ProFin — atualização 0193 (fila do fechamento: serviço inativo em todas as unidades). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzzo_fila_fechamento_servico_inativo.sql', cab193 + readFileSync('supabase/migrations/0193_fila_fechamento_servico_inativo.sql', 'utf8'))

const cab194 = ['-- ProFin — atualização 0194 (busca de unidades direto no consolidado do Opslog, para vincular ao contrato). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzzp_busca_de_unidades_no_consolidado.sql', cab194 + readFileSync('supabase/migrations/0194_busca_de_unidades_no_consolidado.sql', 'utf8'))

const cab195 = ['-- ProFin — atualização 0195 (unidades e empresas do Cálculo vêm do consolidado do Opslog). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzzq_unidades_e_empresas_do_consolidado.sql', cab195 + readFileSync('supabase/migrations/0195_unidades_e_empresas_do_consolidado.sql', 'utf8'))

const cab196 = ['-- ProFin — atualização 0196 (Serviços a completar: faixa 1 vazia numa unidade não é pendência quando as placas são somadas). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzzr_servicos_a_completar_faixa_somada.sql', cab196 + readFileSync('supabase/migrations/0196_servicos_a_completar_faixa_somada.sql', 'utf8'))

const cab197 = ['-- ProFin — atualização 0197 (média de dias de atraso do cliente, para o Score preditivo e a ficha do cliente). Pode ser rodado de novo sem erro.', '-- Rode no SQL Editor, ANTES de publicar o site novo.', '', ''].join(String.fromCharCode(10))
writeFileSync('supabase/deploy/99_zzzs_media_de_dias_de_atraso_do_cliente.sql', cab197 + readFileSync('supabase/migrations/0197_media_de_dias_de_atraso_do_cliente.sql', 'utf8'))

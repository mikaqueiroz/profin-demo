import { describe, expect, it } from 'vitest'
import { linhasGuias, montarAbasApuracao, pontosDeAtencao } from './apuracaoXlsx'
import { parseNfe } from './fechamentoContabilXlsx'
import type { Apuracao, EntradaApuracao } from '@/data/apuracao'

const entrada = (p: Partial<EntradaApuracao>): EntradaApuracao => ({
  numero: '1', serie: '1', data_emissao: '2026-09-05', situacao: 'Importada pelo agente', cnpj: '98701543000130', cliente: 'KAZOO', valor: 1000, categorias: 'Materiais Extras', natureza: 'Compra', valor_icms: 0, valor_pis: 0, valor_cofins: 0,
  uf: 'SP', uf_origem: 'fornecedor', sit: 'difal', aliquota_interestadual: 0.12, aliquota_ajustada: false, tratamento_ajustado: null, observacao: null, motivo_regra: null,
  icms_interestadual: 120, base_interna: 1060.24, icms_interno: 180.24, difal: 60.24, difal_se_cobrado: 0, ...p,
})
// os números de 09/2026 da planilha da Contabix
const base: Apuracao = {
  competencia: '2026-09-01', prazo_contabix: '2026-10-10', base_servicos: 1557143.39, iss: 31142.87, iss_nfse: 31142.87, prefeitura_total: 1557143.39, prefeitura_validado: true,
  nfse_qtd: 575, nfse_canceladas: 63, nfse_canceladas_valor: 256599.39, multas_emitidas: 1952.1,
  pis_c_debito: 10121.43, cofins_c_debito: 46714.3, ret_pis_c: 213.5, ret_cofins_c: 985.39, pis_c_guia: 9907.93, cofins_c_guia: 45728.91,
  saidas_venda_valor: 0, icms_debito: 0, pis_venda: 0, cofins_venda: 0, multas_recebidas_bruto: 3842.1, multas_recebidas_qtd: 3, multas_pis: 63.39, multas_cofins: 292,
  fin_juros_multas: 2653.62, fin_rendimentos: 18385.11, fin_descontos: 0.05, fin_pis: 136.75, fin_cofins: 841.55,
  pis_nc_debito: 200.15, cofins_nc_debito: 1133.55, credito_pis: 333.2, credito_cofins: 1535.22, credito_origem: 'entradas', credito_pis_digitado: 333.2, credito_cofins_digitado: 1535.22,
  pis_nc_guia: 0, cofins_nc_guia: 0, pis_nc_saldo_credor: 133.05, cofins_nc_saldo_credor: 401.67, difal: 648.93, icms_guia: 648.93, total_guias: 87428.64,
  contabix: { iss: 31142.95, icms: 648.92, pis_c: null, cofins_c: null, pis_nc: null, cofins_nc: null }, ret_pis_cumulativo: 213.5, ret_cofins_cumulativo: 985.39,
  entradas_qtd: 2, entradas_sem_uf: 0, entradas_sem_uf_valor: 0, nao_cobrado_informatica_valor: 19159.72, nao_cobrado_informatica_difal: 1154.2,
  entradas: [entrada({ numero: '295', valor: 160.38, difal: 9.66 }), entrada({ numero: '3001', categorias: 'Equipamentos de Informática', sit: 'nao_cobrado', difal: 0, difal_se_cobrado: 500, valor_pis: 96.78, valor_cofins: 445.79, motivo_regra: 'Informática' })],
  saidas_fora_de_venda_com_imposto: [{ numero: '1600', serie: '1', cliente: 'Q&W', natureza: 'Remessa para conserto', valor: 100, icms: 0, pis: 1.65, cofins: 7.6 }],
  remessas_comodato: 87500, perdas_qtd: 4, perdas_valor: 8826.35, valores_faltando: [],
}

describe('apuração de impostos', () => {
  it('monta a tabela de guias com os débitos, créditos e a coluna da Contabix', () => {
    const g = linhasGuias(base)
    expect(g.map((x) => x.tributo)).toEqual(['ISS', 'ICMS próprio + DIFAL', 'PIS cumulativo (faturamento)', 'COFINS cumulativo (faturamento)', 'PIS não cumulativo', 'COFINS não cumulativo'])
    expect(g[0]).toMatchObject({ guia: 31142.87, contabix: 31142.95 })
    expect(g[2]).toMatchObject({ debito: 10121.43, creditos: -213.5, guia: 9907.93 })
    expect(g[4]).toMatchObject({ guia: 0, creditos: -333.2 })
  })
  it('lista os pontos de atenção que a Contabix precisa ver (saldo credor, informática, remessa com imposto, perdas)', () => {
    const t = pontosDeAtencao(base).map((p) => p.titulo)
    expect(t).toEqual(expect.arrayContaining(['PIS/COFINS não cumulativo com saldo credor', 'Informática tratada como sem DIFAL', 'Saída que não é venda com imposto destacado', 'Perdas do mês', 'NFS-e canceladas', 'Multas recebidas', 'Retenções sofridas']))
    expect(pontosDeAtencao(base).find((p) => p.titulo.startsWith('Informática'))?.impacto).toBe(1154.2)
  })
  it('avisa quando falta o estado do fornecedor e quando o crédito difere do fechamento contábil', () => {
    const t = pontosDeAtencao({ ...base, entradas_sem_uf: 3, entradas_sem_uf_valor: 300, credito_pis_digitado: 10 }).map((p) => p.titulo)
    expect(t).toContain('Compras sem estado do fornecedor')
    expect(t).toContain('Crédito diferente do informado no fechamento contábil')
  })
  it('exporta as abas CONFERÊNCIA, GUIAS, DIFAL, NÃO COBRADO DIFAL e as bases', () => {
    const abas = montarAbasApuracao(base, [], [])
    expect(abas.map((a) => a.nome)).toEqual(['CONFERÊNCIA', 'GUIAS', 'DIFAL', 'NÃO COBRADO DIFAL', 'E - Produtos', 'S - Produtos', 'S - Serviços', 'Canceladas'])
    expect(abas[2].linhas).toHaveLength(1)
    expect(abas[3].linhas).toHaveLength(1)
    expect(abas[0].linhas[0]).toMatchObject({ a: 'Apuração de Impostos – Competência 09/2026' })
  })
})

describe('NF-e com a coluna de estado', () => {
  it('lê a UF da coluna “Estado (Cliente ou Fornecedor)” do Omie (ou “UF”/“Estado”)', () => {
    const cab = ['Tipo da NF-e', 'Emissão', 'Situação', 'Número da NF-e', 'Série', 'Valor da NF-e', 'Estado (Cliente ou Fornecedor)']
    const p = parseNfe([cab, ['Entrada', '2026-09-05', 'Importada pelo agente', '295', '1', 160.38, 'rs'], ['Entrada', '2026-09-06', 'Importada pelo agente', '296', '1', 10, null]] as never)
    expect(p.erro).toBeUndefined()
    expect(p.linhas.map((l) => l.uf)).toEqual(['RS', null])
  })
})

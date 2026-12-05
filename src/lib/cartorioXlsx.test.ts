import { describe, expect, it } from 'vitest'
import { estadoProtesto, parseCartorio } from './cartorioXlsx'

const SERIAL = (y: number, m: number, d: number) => Math.round((Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000)

const HEAD = ['Título', 'Devedor', 'TIPO DE CLIENTE', 'Devedor', 'Dt. Vencimento', 'Dt. de Encaminhamento para Cartório', 'Vl. Título', 'Vl. Protesto', 'Dt. de Protesto', 'ACEITO CARTÓRIO',
  'PROTESTADO/SUSTADO', 'STATUS DE PAGAMENTO', 'CONTA CORRENTE', 'Dt. de Pagamento', 'OBSERVAÇÃO', 'ENVIADO PARA ASSESSORIA DE COBRANÇA', 'CARTA DE ANUENCIA ENCAMINHADA']

//          título  contrato     tipo        cliente    venc                 envio                 vl.título       vl.prot.  dt.prot             aceito prot/sust status      conta   dt.pgto              obs          assess  carta
const L = (o: unknown[]) => o
const ROWS = [
  HEAD,
  L([15319, '2023/00137', 'Cancelado', '2 JR EMPREENDIMENTOS', SERIAL(2024, 8, 20), SERIAL(2024, 10, 8), 'R$ 4.330,00', 'R$ 22,50', null, true, true, 'Recebido', 'Perdas', SERIAL(2025, 12, 4), 'DEVOLVIDO PELA ASSESSORIA', false, 'PERDA']),
  L([15571, '2024/00044', 'Ativo', 'TZ SERVICOS', SERIAL(2024, 12, 1), SERIAL(2025, 1, 3), 'R$ 1.200,00', 'R$ 22,50', '-', true, true, 'Recebido', 'Itaú', SERIAL(2025, 1, 15), 'BAIXADA E DEVOVIDA / SUSTADA', false, 'PROTESTO SUSTADO']),
  L([17944, '2023/00184', 'Cancelado', '3F GESSO', SERIAL(2025, 2, 1), SERIAL(2025, 3, 5), 'R$ 2.073,13', 'R$ 22,50', SERIAL(2025, 4, 10), true, true, 'Recebido', 'Itaú', SERIAL(2025, 5, 2), null, true, 'ENCAMINHADO']),
  L([18742, '2025/00001', 'Ativo', 'CLIENTE X', SERIAL(2025, 6, 1), SERIAL(2025, 7, 1), 'R$ 500,00', 'R$ 22,50', null, true, false, 'Atrasado', 'Itaú', null, null, false, null]),
  L([18742, '2025/00001', 'Ativo', 'CLIENTE X', SERIAL(2025, 6, 1), SERIAL(2025, 7, 2), 'R$ 500,00', 'R$ 22,50', null, true, false, 'Atrasado', 'Itaú', null, null, false, null]),   // NF repetida
  L([19000, '2025/00002', 'Ativo', 'CLIENTE Y', SERIAL(2025, 8, 1), SERIAL(2025, 9, 1), 'R$ 800,00', 'R$ 22,50', SERIAL(2025, 10, 1), true, true, 'Atrasado', 'Itaú', null, null, false, null]),
  L([null, null, null, null, null, null, null, null, null, false, false, null, null, null, null, false, null]),                                                                   // linha vazia
]

describe('planilha de cartório', () => {
  const r = parseCartorio(ROWS)

  it('lê as colunas, inclusive os dois "Devedor" (contrato e cliente)', () => {
    expect(r.erro).toBeUndefined()
    const l = r.linhas.find((x) => x.nota_fiscal === '15319')!
    expect(l).toMatchObject({ data_envio: '2024-10-08', valor_protesto: 22.5, contrato_origem: '2023/00137', cliente_origem: '2 JR EMPREENDIMENTOS', vencimento_origem: '2024-08-20', valor_origem: 4330, status_pagamento: 'Recebido', data_pagamento: '2025-12-04', aceito: true, enviado_assessoria: false })
  })

  it('ignora linhas vazias e junta NF repetida (vale a última)', () => {
    expect(r.ignoradas['linha em branco']).toBe(1)
    expect(r.linhas).toHaveLength(5)
    expect(r.repetidas).toEqual(['18742'])
    expect(r.linhas.find((x) => x.nota_fiscal === '18742')!.data_envio).toBe('2025-07-02')
  })

  it('desfecho: sustado, carta encaminhada, protestado e aguardando', () => {
    const e = (nf: string) => r.linhas.find((x) => x.nota_fiscal === nf)!
    expect(e('15571')).toMatchObject({ protestado_sustado: 'sustado', carta_anuencia: false, data_protesto: null })        // "-" não é data
    expect(e('17944')).toMatchObject({ protestado_sustado: 'protestado', carta_anuencia: true, data_protesto: '2025-04-10', enviado_assessoria: true })
    expect(e('19000')).toMatchObject({ protestado_sustado: 'protestado', carta_anuencia: false })
    expect(e('18742')).toMatchObject({ protestado_sustado: null })                                                         // caixa desmarcada
    expect(r.resumo).toMatchObject({ protestado: 3, sustado: 1, aguardando: 1, carta: 1, assessoria: 1 })
  })

  it('PERDA e outros desfechos sem campo próprio vão para a observação', () => {
    expect(r.linhas.find((x) => x.nota_fiscal === '15319')!.observacao).toBe('DEVOLVIDO PELA ASSESSORIA')
    expect(r.linhas.find((x) => x.nota_fiscal === '15571')!.observacao).toBe('BAIXADA E DEVOVIDA / SUSTADA')
  })

  it('PERDA na carta ou conta “Perdas” marca o lançamento como perda', () => {
    expect(r.linhas.find((x) => x.nota_fiscal === '15319')!.perda).toBe(true)
    expect(r.linhas.find((x) => x.nota_fiscal === '15571')!.perda).toBe(false)
    expect(r.resumo.perdas).toBe(1)
  })

  it('regras do estado do protesto', () => {
    expect(estadoProtesto('PROTESTO SUSTADO', null, true, null)).toEqual({ estado: 'sustado', carta: false })
    expect(estadoProtesto(null, null, true, 'SUSTACAO DO PROTESTO REALIZADA COM SUCESSO')).toEqual({ estado: 'sustado', carta: false })
    expect(estadoProtesto('ENCAMINHADO', null, true, null)).toEqual({ estado: 'protestado', carta: true })
    expect(estadoProtesto('PAGO EM CARTÓRIO', null, true, null)).toEqual({ estado: 'protestado', carta: false })
    expect(estadoProtesto(null, null, false, null)).toEqual({ estado: null, carta: false })
  })

  it('arquivo de outro tipo gera erro claro', () => {
    expect(parseCartorio([['Situação', 'Contrato']]).erro).toMatch(/Cabeçalho não encontrado/)
  })
})

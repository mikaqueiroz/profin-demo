import { describe, expect, it } from 'vitest'
import { formDoServico, payloadServico, servicoVazio } from './ServicoContratoForm'
import type { ServicoFicha } from '@/data/contratosCad'

describe('início da cobrança do serviço do contrato', () => {
  it('vai no payload como primeiro dia do mês e vazio vira nulo', () => {
    const s = { ...servicoVazio(), codigo: 'SRV00029', modo: 'PLACA-FAIXA', v: { fx1_qtd: '36', fx1_valor: '356,40' }, inicio: '2026-12' }
    expect(payloadServico(s).inicio_cobranca).toBe('2026-12-01')
    expect(payloadServico({ ...s, inicio: '' }).inicio_cobranca).toBeNull()
  })
  it('o formulário de edição lê o início gravado no serviço', () => {
    const f: ServicoFicha = { codigo_produto: 'SRV00029', produto: 'Multas', modo: 'PLACA-FAIXA', origem: 'modelo', itens: 0, unidades: 0, valor_calculado: null, preco: { fx1_qtd: 36, fx1_valor: 356.4, inicio_cobranca: '2026-12-01' }, kits: [] }
    expect(formDoServico(f).inicio).toBe('2026-12')
    expect(formDoServico({ ...f, preco: { fx1_qtd: 36 } }).inicio).toBe('')
  })
})

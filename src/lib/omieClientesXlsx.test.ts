import { describe, expect, it } from 'vitest'
import { COLUNAS_CLIENTES_OMIE, ESTADOS_OMIE } from './omieClientesModelo'
import { estadoOmie, formataCep, linhaClienteOmie, montarClientesOmie, type ClienteOmie } from './omieClientesXlsx'

const completa: ClienteOmie = {
  cnpj: '98013389000104', razao_social: 'Transnova Ltda', nome_fantasia: 'TRANSNOVA', contato: 'Maria', endereco: 'Rua das Flores', numero: '120', bairro: 'Centro', complemento: 'Sala 2', estado: 'SC', cidade: 'Florianópolis', cep: '88010000',
  ddd_telefone: '48', telefone: '33334444', email: 'financeiro@transnova.com.br', inscricao_estadual: '123', tipo_atividade: '2', cnae: '6201501', optante_simples: true, produtor_rural: false, contribuinte: true, parcelas_padrao: 1, gerar_boleto: true,
  limite_credito: 1500.5, dados_bancarios: { banco: '001 - Banco do Brasil S.A.', agencia: '1234', conta: '999-9', transferencia_padrao: false }, endereco_entrega: { cnpj: '12345678000195', nome: 'Filial', estado: 'sp', cidade: 'São Paulo', cep: '01001000' },
}

describe('planilha de empresas do Omie (modelo v1.5.17)', () => {
  it('o modelo tem as 61 colunas do Omie, de “Código de Integração” a “Chave PIX”', () => {
    expect(COLUNAS_CLIENTES_OMIE).toHaveLength(61)
    expect(COLUNAS_CLIENTES_OMIE[0].titulo).toBe('Código de Integração')
    expect(COLUNAS_CLIENTES_OMIE[1].titulo).toBe('Razão Social / Nome Completo *')
    expect(COLUNAS_CLIENTES_OMIE[60].titulo).toBe('Chave PIX')
    expect(ESTADOS_OMIE).toContain('SC - Santa Catarina')
  })
  it('cada linha tem uma célula por coluna e os valores caem na coluna certa', () => {
    const l = linhaClienteOmie(completa)
    expect(l).toHaveLength(61)
    const col = (titulo: string, ocorrencia = 0) => { let n = -1; for (let i = 0; i < COLUNAS_CLIENTES_OMIE.length; i++) if (COLUNAS_CLIENTES_OMIE[i].titulo === titulo && ++n === ocorrencia) return i; throw new Error(titulo) }
    expect(l[col('CNPJ/CPF')]).toBe('98.013.389/0001-04')
    expect(l[col('Código de Integração')]).toBe('98013389000104')
    expect(l[col('É um Cliente?')]).toBe('Sim'); expect(l[col('É um Fornecedor?')]).toBe('Não')
    expect(l[col('Endereço', 0)]).toBe('Rua das Flores'); expect(l[col('Estado', 0)]).toBe('SC - Santa Catarina'); expect(l[col('CEP', 0)]).toBe('88010-000'); expect(l[col('País')]).toBe('Brasil')
    expect(l[col('Tipo de Atividade')]).toBe('2 - Prestação de Serviços'); expect(l[col('CNAE Principal')]).toBe('6201501')
    expect(l[col('Optante do Simples Nacional')]).toBe('Sim'); expect(l[col('Produtor Rural')]).toBe('Não')
    expect(l[col('Dados Bancários - Banco')]).toBe('001 - Banco do Brasil S.A.'); expect(l[col('Dados Bancários - Definir transferência como forma de pagamento padrão')]).toBe('Não')
    expect(l[col('Inscrição Estadual', 0)]).toBe('123'); expect(l[col('Inscrição Estadual', 1)]).toBe('')
    expect(l[col('Estado', 1)]).toBe('SP - São Paulo'); expect(l[col('CEP', 1)]).toBe('01001-000'); expect(l[col('CNPJ/CPF (do recebedor)')]).toBe('12.345.678/0001-95')
    expect(l[col('Limite de Crédito')]).toBe('1500,5')
  })
  it('um cliente por CNPJ, em ordem de razão social, e avisa o que falta para o Omie', () => {
    const r = montarClientesOmie([
      { cnpj: '98013389000104', razao_social: 'Transnova Ltda', nome_fantasia: 'TRANSNOVA' }, { cnpj: '98013389000104', razao_social: 'Outra', nome_fantasia: null },
      { cnpj: '12345678901', razao_social: null, nome_fantasia: 'Pessoa Física' }, { ...completa, cnpj: '99999999000199', razao_social: 'Alfa Completa' }])
    expect(r.total).toBe(3)
    expect(r.linhas.map((l) => l[1])).toEqual(['Alfa Completa', 'Pessoa Física', 'Transnova Ltda'])
    expect(r.linhas[1][2]).toBe('123.456.789-01')
    expect(r.linhas.every((l) => l.length === r.cabecalho.length)).toBe(true)
    expect(r.semEndereco).toBe(2)
    expect(r.avisos[0]).toMatch(/2 empresa\(s\) sem endereço/)
  })
  it('formata CEP e estado como o Omie aceita', () => {
    expect(formataCep('88010000')).toBe('88010-000'); expect(formataCep('')).toBe('')
    expect(estadoOmie('rs')).toBe('RS - Rio Grande do Sul'); expect(estadoOmie(null)).toBe('')
  })
})

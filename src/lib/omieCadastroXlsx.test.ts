import { describe, expect, it } from 'vitest'
import { ajustaEmails, parseCadastroOmie, separaEndereco, separaTelefone } from './omieCadastroXlsx'

const CAB = ['Situação', 'Tags', 'CNPJ / CPF', 'Razão Social / Nome Completo', 'Nome Fantasia / Nome Abreviado', 'Telefone', 'Contato', 'E-mail', 'Cidade', 'Estado', 'Endereço', 'Bairro', 'CEP', 'Banco', 'Agência', 'Conta Corrente', 'Inscrição Estadual', 'Contribuinte do ICMS', 'Inscrição Municipal', 'Tipo de Atividade', 'Número de Parcelas (padrão)', 'Vendedor (padrão)', 'E-mail para NF-e e Boleto', 'Boleto ao Emitir NF-e', 'Faturamento Bloqueado']

describe('cadastro das empresas (exportação do Omie)', () => {
  it('separa telefone, endereço e e-mails', () => {
    expect(separaTelefone('(11) 2207-1350')).toEqual({ ddd: '11', numero: '2207-1350' })
    expect(separaTelefone('(48) 99999-1234 / (48) 3333-4444')).toEqual({ ddd: '48', numero: '99999-1234' })
    expect(separaTelefone(null)).toEqual({ ddd: null, numero: null })
    expect(separaEndereco('AVENIDA COMENDADOR BONFIGLIOLI, 737')).toEqual({ endereco: 'AVENIDA COMENDADOR BONFIGLIOLI', numero: '737', complemento: null })
    expect(separaEndereco('RUA TRAJANO MARGARIDA, 295 - LOJA 01')).toEqual({ endereco: 'RUA TRAJANO MARGARIDA', numero: '295', complemento: 'LOJA 01' })
    expect(separaEndereco('RODOVIA BR 116, S/N')).toMatchObject({ endereco: 'RODOVIA BR 116', numero: 'S/N' })
    expect(separaEndereco('ESTRADA VELHA')).toEqual({ endereco: 'ESTRADA VELHA', numero: null, complemento: null })
    expect(ajustaEmails('a@x.com,b@x.com, lixo ,a@x.com', 500)).toBe('a@x.com;b@x.com')
    expect(ajustaEmails('a@x.com,b@y.com', 10)).toBe('a@x.com')
  })
  it('lê o relatório e devolve os campos no formato do cadastro, um por CNPJ', () => {
    const p = parseCadastroOmie([['Prometa - Serviços e NFS-e - Clientes'], [], CAB,
      ['Ativo', 'Cliente', '98.514.627/0001-65', '1 UNIAO CARGAS LTDA', '1 ALIANCA', '(11) 2207-1350', null, 'financeiro@1uniaocargas.com.br,x@y.com', 'São Paulo (SP)', 'SP', 'RUA DONA MARIA QUEDAS, 112', 'JARDIM ANDARAI', '02175-010', '001 - Banco do Brasil S.A.', '1234', null, '118.645.635.117', 'Sim', null, 'Prestação de Serviços', 1, 'Fulano', null, 'Não', 'Não'],
      ['Inativo', 'Fornecedor', '98.514.627/0001-65', 'DUPLICADO', null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null, null],
      [null, null, null, 'sem documento']] as never)
    expect(p.erro).toBeUndefined()
    expect(p.linhas).toHaveLength(1); expect(p.duplicados).toBe(1); expect(p.clientes).toBe(1)
    expect(p.linhas[0].cnpj).toBe('98514627000165')
    expect(p.linhas[0].campos).toMatchObject({ razao_social: '1 UNIAO CARGAS LTDA', cidade: 'São Paulo', estado: 'SP', cep: '02175010', endereco: 'RUA DONA MARIA QUEDAS', numero: '112', bairro: 'JARDIM ANDARAI', ddd_telefone: '11', telefone: '2207-1350',
      email: 'financeiro@1uniaocargas.com.br;x@y.com', inscricao_estadual: '118.645.635.117', contribuinte: true, tipo_atividade: '2', parcelas_padrao: 1, vendedor_padrao: 'Fulano', gerar_boleto: false, bloquear_faturamento: false, dados_bancarios: { banco: '001 - Banco do Brasil S.A.', agencia: '1234' } })
    expect(p.linhas[0].campos.tags).toBeUndefined()
  })
  it('recusa arquivo que não é a exportação de clientes', () => {
    expect(parseCadastroOmie([['a', 'b'], [1, 2]] as never).erro).toMatch(/Cabeçalho não encontrado/)
  })
})

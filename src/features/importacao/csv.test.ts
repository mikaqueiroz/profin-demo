import { describe, expect, it } from 'vitest'
import { parseFatColaboradores, parseFatConsolidado } from '@/lib/faturamentoXlsx'
import { decodificarCsv, ehCsv, lerCsvTexto } from './csv'

const consolidado = '﻿COMPETENCIA,COD EMPRESA,EMPRESA,COD UNIDADE,UNIDADE,USADA PARA,TOTAL DE PLACAS,TOTAL DE USUARIOS CONTROLE DE JORNADA,MULTAS - PLACAS MONITORADAS,MULTAS - INDICACOES DE CONDUTOR\r\n01/12/2026,1,Fenix Transportes,1,AMB_BAR,OPERACIONAL,86,63,-,-\r\n01/12/2026,1,Fenix Transportes,6,AMB_NIT,OPERACIONAL,95,-,-,-\r\n'

describe('leitura de CSV das importações', () => {
  it('lê o consolidado do Opslog com a data em dia/mês/ano (01/12/2026 é 1º de dezembro) e devolve números como números', () => {
    const rows = lerCsvTexto(decodificarCsv(new TextEncoder().encode(consolidado).buffer as ArrayBuffer))
    expect(rows[0][0]).toBe('COMPETENCIA'); expect(rows[1][0]).toBe('01/12/2026'); expect(rows[1][1]).toBe(1); expect(rows[1][6]).toBe(86); expect(rows[1][8]).toBe('-')
    const p = parseFatConsolidado(rows)
    expect(p.erro).toBeUndefined(); expect(p.competencia).toBe('2026-12-01'); expect(p.resumo.unidades).toBe(2); expect(p.resumo.placas).toBe(181)
  })
  it('aceita aspas, vírgula dentro do campo, aspas duplicadas e quebra de linha dentro do campo', () => {
    const rows = lerCsvTexto('a,b,c\n"1,5","diz ""oi""","linha 1\nlinha 2"\n')
    expect(rows).toEqual([['a', 'b', 'c'], ['1,5', 'diz "oi"', 'linha 1\nlinha 2']])
  })
  it('detecta ponto e vírgula, mantém zeros à esquerda como texto e ignora linhas em branco', () => {
    const rows = lerCsvTexto('cpf;valor;obs\n03026351571;12.5;\n\n33063169897;7;x\n')
    expect(rows).toEqual([['cpf', 'valor', 'obs'], ['03026351571', 12.5, null], [33063169897, 7, 'x']])
  })
  it('lê o arquivo de colaboradores e conta os ativos por empresa e unidade', () => {
    const csv = 'NOME EMPRESA,NOME UNIDADE,USADA PARA,CPF_COLABORADOR,NOME_COLABORADOR,STATUS_COLABORADOR\nAcme,Matriz,OPERACIONAL,03026351571,Ana,ATIVO\nAcme,Matriz,OPERACIONAL,33063169897,Bia,ATIVO\nAcme,Filial,OPERACIONAL,11111111111,Cris,INATIVO\n'
    const p = parseFatColaboradores(lerCsvTexto(csv))
    expect(p.erro).toBeUndefined(); expect(p.linhas.find((l) => l.unidade === 'Matriz')?.ativos).toBe(2)
  })
  it('cai para Windows-1252 quando o arquivo não é UTF-8 e reconhece .csv pelo nome', () => {
    const bytes = new Uint8Array([0x4e, 0x6f, 0x6d, 0x65, 0x3a, 0x20, 0x4a, 0x6f, 0xe3, 0x6f]) // "Nome: João" em Latin-1
    expect(decodificarCsv(bytes.buffer)).toBe('Nome: João')
    expect(ehCsv({ name: 'veiculos - data 24-11-2026.CSV' })).toBe(true); expect(ehCsv({ name: 'planilha.xlsx' })).toBe(false)
  })
})

// Leitura do relatório do Omie “Faturamento por cliente e por serviço” (extrato OS por Cliente), de UM mês.
// Colunas localizadas pelo NOME do cabeçalho (o arquivo tem título e filtros antes). Funções puras sobre matriz de células.
import { normalizar, paraData, paraDocumento, paraNumero, type Matriz } from './omie'

export interface FatServicoImport {
  cnpj: string
  cliente: string | null
  servico: string
  situacao: string | null
  quantidade: number
  valor_unitario: number
  valor_total: number
  data_faturamento: string
  tipo_faturamento: string | null
}

export interface ResultadoFatServicos {
  linhas: FatServicoImport[]
  /** Mês faturado (AAAA-MM-01), quando todas as datas caem no mesmo mês. */
  periodo: string | null
  /** Meses encontrados no arquivo, com a quantidade de linhas (para explicar o erro de período). */
  meses: Record<string, number>
  ignoradas: Record<string, number>
  avisos: string[]
  resumo: { clientes: number; servicos: number; valor: number; pontuais: number }
  colunas: Array<{ campo: string; rotulo: string; obrigatoria: boolean; encontrada: string | null }>
  linhaCabecalho: number
  erro?: string
}

const texto = (v: unknown): string | null => { if (v == null) return null; const s = String(v).trim(); return s && s !== 'undefined' ? s : null }

/** Número do Excel, ou texto com “R$”, em formato brasileiro (1.234,56) ou americano (1,234.56). */
function numero(v: unknown): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0
  const s = String(v ?? '').replace(/R\$|\s/g, '')
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) return Number(s.replace(/,/g, ''))
  return paraNumero(s) ?? 0
}

const CAMPOS: Array<{ campo: string; rotulo: string; obrigatoria: boolean; achar: (h: string) => boolean }> = [
  { campo: 'cliente', rotulo: 'Cliente (Nome Fantasia)', obrigatoria: false, achar: (h) => h.startsWith('cliente') },
  { campo: 'servico', rotulo: 'Descrição do serviço', obrigatoria: true, achar: (h) => h.startsWith('descricao do servico') },
  { campo: 'situacao', rotulo: 'Situação', obrigatoria: false, achar: (h) => h === 'situacao' },
  { campo: 'quantidade', rotulo: 'Quantidade', obrigatoria: false, achar: (h) => h === 'quantidade' },
  { campo: 'valor_unitario', rotulo: 'Valor unitário', obrigatoria: true, achar: (h) => h === 'valor unitario' },
  { campo: 'valor_total', rotulo: 'Total do serviço', obrigatoria: true, achar: (h) => h === 'total do servico' },
  { campo: 'data', rotulo: 'Data do faturamento', obrigatoria: true, achar: (h) => h.startsWith('data do faturamento') },
  { campo: 'cnpj', rotulo: 'CNPJ/CPF', obrigatoria: true, achar: (h) => h.startsWith('cnpj') },
  { campo: 'tipo', rotulo: 'Tipo de faturamento do contrato', obrigatoria: false, achar: (h) => h.startsWith('tipo de faturamento') },
]

/** Serviço que não é reajustado na renovação: avulso (tipo “N/D”) ou implantação. */
export const servicoPontual = (tipo: string | null, servico: string) => /^n\/?d/i.test(tipo ?? '') || /^implanta/i.test(servico)

export function parseFaturamentoServicos(rows: Matriz): ResultadoFatServicos {
  const base: ResultadoFatServicos = { linhas: [], periodo: null, meses: {}, ignoradas: {}, avisos: [], resumo: { clientes: 0, servicos: 0, valor: 0, pontuais: 0 }, colunas: [], linhaCabecalho: 0 }
  const ign = (m: string) => { base.ignoradas[m] = (base.ignoradas[m] ?? 0) + 1 }

  const h0 = rows.findIndex((r, i) => i < 15 && (r ?? []).some((c) => normalizar(c).startsWith('descricao do servico')) && (r ?? []).some((c) => normalizar(c).startsWith('data do faturamento')))
  if (h0 < 0) return { ...base, erro: 'Cabeçalho não encontrado (esperadas as colunas “Descrição do Serviço” e “Data do Faturamento”). Confira se é o relatório “Faturamento por cliente e por serviço” do Omie.' }
  base.linhaCabecalho = h0
  const head = (rows[h0] ?? []).map(normalizar)
  const idx: Record<string, number> = {}
  base.colunas = CAMPOS.map((c) => {
    const i = head.findIndex(c.achar)
    if (i >= 0) idx[c.campo] = i
    return { campo: c.campo, rotulo: c.rotulo, obrigatoria: c.obrigatoria, encontrada: i >= 0 ? String(rows[h0][i]) : null }
  })
  const faltando = base.colunas.filter((c) => c.obrigatoria && !c.encontrada).map((c) => c.rotulo)
  if (faltando.length) return { ...base, erro: `Colunas obrigatórias não encontradas: ${faltando.join(', ')}.` }

  const get = (r: unknown[], campo: string) => (idx[campo] != null ? r[idx[campo]] : null)
  for (let i = h0 + 1; i < rows.length; i++) {
    const r = rows[i]
    if (!r || r.every((c) => c == null || String(c).trim() === '')) continue
    const servico = texto(get(r, 'servico'))
    if (!servico) { ign('sem descrição do serviço (linha de total)'); continue }
    const situacao = texto(get(r, 'situacao'))
    if (situacao && !/^faturad/i.test(situacao)) { ign(`situação “${situacao}” (só entram os faturados)`); continue }
    const cnpj = paraDocumento(get(r, 'cnpj') as never)
    if (!cnpj) { ign('CNPJ/CPF ausente ou inválido'); continue }
    const data = paraData(get(r, 'data') as never)
    if (!data) { ign('data de faturamento ausente'); continue }
    base.linhas.push({
      cnpj, cliente: texto(get(r, 'cliente')), servico, situacao, quantidade: idx.quantidade != null ? numero(get(r, 'quantidade')) || 1 : 1,
      valor_unitario: numero(get(r, 'valor_unitario')), valor_total: numero(get(r, 'valor_total')), data_faturamento: data, tipo_faturamento: texto(get(r, 'tipo')),
    })
  }
  if (!base.linhas.length) return { ...base, erro: 'Nenhuma linha de serviço faturado encontrada no relatório.' }

  for (const l of base.linhas) { const m = l.data_faturamento.slice(0, 7) + '-01'; base.meses[m] = (base.meses[m] ?? 0) + 1 }
  const meses = Object.keys(base.meses)
  base.periodo = meses.length === 1 ? meses[0] : null
  base.resumo = {
    clientes: new Set(base.linhas.map((l) => l.cnpj)).size, servicos: base.linhas.length, valor: base.linhas.reduce((s, l) => s + l.valor_total, 0),
    pontuais: base.linhas.filter((l) => servicoPontual(l.tipo_faturamento, l.servico)).length,
  }
  return base
}

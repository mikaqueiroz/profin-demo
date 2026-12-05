// Planilha de importação de contratos do Omie (modelo Omie_Contratos v1.5.1) gerada a partir dos contratos e serviços do ProFin.
// A planilha do Omie é protegida: o arquivo gerado segue a MESMA ordem de colunas do modelo para você copiar as linhas (a partir da linha 6) e colar no modelo original.
import { COLUNAS_OMIE } from './omieModelo'
import { CAMPOS_OMIE, valorOmie, type ValoresOmie } from './omieCampos'

export interface LinhaContratoOmie {
  contrato: string; cnpj: string; cliente: string | null; razao_social: string | null; situacao: string; vigencia_inicial: string | null; vigencia_final: string | null
  dia_faturamento: number | null; tipo_faturamento: string | null; periodicidade_meses: number; vendedor: string | null; projeto_omie: string | null; observacoes: string | null
  codigo_produto: string | null; produto: string | null; modo: string | null; quantidade: number | null; valor_unitario: number | null; valor_total: number | null; origem_valor: string | null
}

/** Valores que o Omie exige e a tela de geração informa uma vez (usados quando o padrão do Omie cadastrado no ProFin não define o campo). */
export interface PadroesOmie {
  categoria: string; contaCorrente: string
  tipoVencimento: 'Número de dias após faturar' | 'Fixar dia do mês (1 a 31)'; diasVencimento: string
  tributacao: string; codServicoMunicipal: string; codLC116: string
}
export const PADROES_OMIE: PadroesOmie = { categoria: 'Serviços Prestados', contaCorrente: '', tipoVencimento: 'Fixar dia do mês (1 a 31)', diasVencimento: '', tributacao: '', codServicoMunicipal: '', codLC116: '' }

/** O que está cadastrado no ProFin: padrão da Prometa (omie_padroes) e as exceções por contrato e por serviço (chave “contrato|SRV”). Vale serviço > contrato > padrão. */
export interface ExtrasOmie { padroes: ValoresOmie; porContrato: Record<string, ValoresOmie>; porServico: Record<string, ValoresOmie>; /** padrão por código de serviço (SRV) */ porSrv?: Record<string, ValoresOmie> }

const TIPO_FATURAMENTO: Record<number, string> = { 1: 'Todo Mês (mensal)', 2: 'A cada 2 meses (bimestral)', 3: 'A cada 3 meses (trimestral)', 4: 'A cada 4 meses (quadrimestral)', 5: 'A cada 5 meses (quinquemestral)', 6: 'A cada 6 meses (semestral)', 12: 'A cada 12 meses (anual)' }
const dataBR = (iso: string | null) => { if (!iso) return ''; const [a, m, d] = iso.slice(0, 10).split('-'); return `${d}/${m}/${a}` }
const cnpjFmt = (c: string) => { const d = c.replace(/\D/g, ''); return d.length === 14 ? d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5') : d.length === 11 ? d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : c }
const indice = (inicio: string) => COLUNAS_OMIE.findIndex((c) => c.titulo.startsWith(inicio))
const vazio = (v: unknown) => v == null || String(v).trim() === ''
const celula = (tipo: string, v: unknown): string | number => (tipo === 'numero' && !Number.isNaN(Number(String(v).replace(',', '.'))) ? Number(String(v).replace(',', '.')) : String(v))
// campos que o Omie exige: sem eles a linha não importa
const OBRIGATORIOS: Array<[chave: string, rotulo: string]> = [['conta_corrente', 'Conta corrente'], ['dias_vencimento', 'Dias de vencimento'], ['tributacao', 'Tributação do serviço'], ['cod_servico_municipal', 'Código do serviço municipal'], ['cod_lc116', 'Código LC116']]

export interface ResultadoModeloOmie { cabecalho: string[]; linhas: Array<Array<string | number>>; /** o contrato de cada linha (mesma ordem de `linhas`) */ chaves: string[]; avisos: string[]; contratos: number; servicos: number; semValor: number }

/** Uma linha por contrato e serviço (o cabeçalho do contrato se repete em cada linha, como no modelo do Omie). */
export function montarModeloOmie(dados: LinhaContratoOmie[], p: PadroesOmie, extras?: ExtrasOmie): ResultadoModeloOmie {
  const col = {
    codInt: indice('Código de Integração'), cliente: indice('Cliente'), numero: indice('Nº do Contrato'), ini: indice('Vigência Inicial'), fim: indice('Vigência Final'), dia: indice('Dia de Faturamento'),
    tipoFat: indice('Tipo de Faturamento'), vendedor: indice('Vendedor'), projeto: indice('Projeto'), obs: indice('Observações'),
    codItem: indice('Código de Integração do Item'), qtd: indice('Quantidade'), valor: indice('Valor Mensal Unitário'), descr: indice('Descrição do Serviço'),
  }
  // padrão efetivo: o da tela de geração, completado/substituído pelo cadastrado no ProFin
  const pad: ValoresOmie = { categoria: p.categoria, conta_corrente: p.contaCorrente, tipo_vencimento: p.tipoVencimento, dias_vencimento: p.diasVencimento, tributacao: p.tributacao, cod_servico_municipal: p.codServicoMunicipal, cod_lc116: p.codLC116 }
  for (const [k, v] of Object.entries(extras?.padroes ?? {})) if (!vazio(v)) pad[k] = v
  const campos = CAMPOS_OMIE.map((c) => ({ ...c, i: COLUNAS_OMIE.findIndex((x) => x.titulo.startsWith(c.coluna)) })).filter((c) => c.i >= 0)
  const avisos: string[] = []; const contratos = new Set<string>(); let servicos = 0; let semValor = 0
  const seq = new Map<string, number>(); const faltam = new Set<string>()
  const linhas = dados.map((d) => {
    const l: Array<string | number> = COLUNAS_OMIE.map(() => '')
    contratos.add(d.contrato)
    l[col.codInt] = d.contrato; l[col.cliente] = cnpjFmt(d.cnpj); l[col.numero] = d.contrato; l[col.ini] = dataBR(d.vigencia_inicial); l[col.fim] = dataBR(d.vigencia_final)
    l[col.dia] = d.dia_faturamento ?? ''; l[col.tipoFat] = TIPO_FATURAMENTO[d.periodicidade_meses] ?? TIPO_FATURAMENTO[1]
    l[col.vendedor] = d.vendedor ?? ''; l[col.projeto] = d.projeto_omie ?? ''; l[col.obs] = d.observacoes ?? ''
    const ec = extras?.porContrato[d.contrato]; const es = d.codigo_produto ? extras?.porServico[`${d.contrato}|${d.codigo_produto}`] : undefined
    if (d.codigo_produto) {
      servicos++
      const n = (seq.get(`${d.contrato}|${d.codigo_produto}`) ?? 0) + 1; seq.set(`${d.contrato}|${d.codigo_produto}`, n)
      l[col.codItem] = n === 1 ? `${d.contrato}-${d.codigo_produto}` : `${d.contrato}-${d.codigo_produto}-${n}`
      l[col.qtd] = d.quantidade ?? 1; l[col.valor] = d.valor_unitario ?? ''
      l[col.descr] = [d.codigo_produto, d.produto].filter(Boolean).join(' - ')
      if (d.valor_unitario == null) semValor++
    }
    for (const c of campos) {
      if (c.nivel === 'servico' && !d.codigo_produto) continue
      const v = valorOmie(c.key, pad, ec, es, d.codigo_produto ? extras?.porSrv?.[d.codigo_produto] : undefined)
      if (!vazio(v)) l[c.i] = celula(c.tipo, v)
    }
    for (const [k, rotulo] of OBRIGATORIOS) {
      const c = CAMPOS_OMIE.find((x) => x.key === k)
      if (c && (c.nivel === 'contrato' || d.codigo_produto) && vazio(valorOmie(k, pad, ec, es, d.codigo_produto ? extras?.porSrv?.[d.codigo_produto] : undefined))) faltam.add(rotulo)
    }
    return l
  })
  const porContrato = new Map<string, LinhaContratoOmie>(); for (const d of dados) if (!porContrato.has(d.contrato)) porContrato.set(d.contrato, d)
  const semDia = [...porContrato.values()].filter((d) => d.dia_faturamento == null).length
  if (semDia) avisos.push(`${semDia} contrato(s) sem dia de faturamento (coluna obrigatória do Omie): preencha na planilha.`)
  const semServ = [...porContrato.values()].filter((d) => !dados.some((x) => x.contrato === d.contrato && x.codigo_produto)).length
  if (semServ) avisos.push(`${semServ} contrato(s) sem serviço: saem só com o cabeçalho.`)
  if (semValor) avisos.push(`${semValor} serviço(s) sem valor (ainda sem unidades para calcular): complete o valor mensal unitário na planilha.`)
  if (faltam.size) avisos.push(`Obrigatórios do Omie sem valor (defina em “Padrões do Omie” ou no contrato): ${[...faltam].join(', ')}.`)
  return { cabecalho: COLUNAS_OMIE.map((c) => c.titulo), linhas, chaves: dados.map((d) => d.contrato), avisos, contratos: contratos.size, servicos, semValor }
}

/** Baixa o arquivo no mesmo formato do modelo: linhas 1–3 em branco, dicas na linha 4, títulos na linha 5, dados a partir da linha 6 (coluna A vazia). */
export async function baixarModeloOmie(r: ResultadoModeloOmie, nome: string) {
  const XLSX = await import('xlsx')
  const aoa: Array<Array<string | number>> = [[''], [''], [''], ['', ...COLUNAS_OMIE.map((c) => c.dica)], ['', ...r.cabecalho], ...r.linhas.map((l) => ['', ...l])]
  const ws = XLSX.utils.aoa_to_sheet(aoa)
  ws['!cols'] = [{ wch: 2 }, ...COLUNAS_OMIE.map((c) => ({ wch: Math.min(40, Math.max(14, c.titulo.length)) }))]
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Omie_Contratos')
  XLSX.writeFile(wb, nome)
}

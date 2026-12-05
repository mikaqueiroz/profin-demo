// Fechamento contábil do mês: leitura dos relatórios do Omie (painel de NFS-e e NF-e de saída/entrada) e montagem da planilha exportada, no formato do “Faturamento <mês>” do Financeiro.
// Colunas localizadas pelo NOME do cabeçalho (o arquivo tem título e filtros antes). Funções puras sobre matriz de células.
import { normalizar, paraData, paraDocumento, paraNumero, type Matriz } from './omie'
import { aba, type AbaXlsx } from './exportXlsx'

export interface NfseImport {
  numero: string; data_emissao: string | null; situacao: string | null; contrato: string | null; os: string | null; rps: string | null; cnpj: string | null; cliente: string | null
  valor_total: number; valor_iss: number; retido: string | null; valor_pis: number; valor_cofins: number; valor_csl: number; valor_ir: number; valor_inss: number
  categorias: string | null; data_cancelamento: string | null
}
export interface NfeImport {
  /** saída ou entrada, pela coluna “Tipo da NF-e” de cada nota */
  tipo?: 'saida' | 'entrada' | null
  numero: string; serie: string | null; data_emissao: string | null; situacao: string | null; operacao: string | null; natureza: string | null; cnpj: string | null; cliente: string | null
  valor: number; categorias: string | null; valor_icms: number; valor_pis: number; valor_cofins: number; data_cancelamento: string | null
  /** estado (UF) do emitente/destinatário, só quando o arquivo traz a coluna; o export padrão do Omie não traz */
  uf?: string | null
}
export interface ResultadoLeitura<T> {
  linhas: T[]; periodo: string | null; meses: Record<string, number>; ignoradas: Record<string, number>; erro?: string
  /** só NF-e: o tipo que o arquivo parece ser (pela coluna “Tipo da NF-e”) */
  tipo?: 'saida' | 'entrada' | 'misto' | null
}

const texto = (v: unknown): string | null => { if (v == null) return null; const s = String(v).trim(); return s && s !== 'undefined' ? s : null }
const num = (v: unknown): number => { if (typeof v === 'number') return Number.isFinite(v) ? v : 0; return paraNumero(v) ?? 0 }
const linhaVazia = (r: unknown[] | undefined) => !r || r.every((c) => c == null || String(c).trim() === '')

type Achar = Array<[campo: string, achar: (h: string) => boolean]>
function colunas(rows: Matriz, h0: number, defs: Achar): Record<string, number> {
  const head = (rows[h0] ?? []).map(normalizar)
  const idx: Record<string, number> = {}
  for (const [campo, achar] of defs) { const i = head.findIndex(achar); if (i >= 0) idx[campo] = i }
  return idx
}
const mesesDe = (datas: Array<string | null>) => {
  const m: Record<string, number> = {}
  for (const d of datas) if (d) { const k = `${d.slice(0, 7)}-01`; m[k] = (m[k] ?? 0) + 1 }
  return m
}

// ── Painel de NFS-e ──
const DEF_NFSE: Achar = [
  ['data', (h) => h === 'data emissao'], ['situacao', (h) => h === 'situacao'], ['contrato', (h) => h === 'contrato'], ['os', (h) => h === 'os'], ['rps', (h) => h === 'rps'],
  ['numero', (h) => h === 'numero'], ['cnpj', (h) => h === 'cpf/cnpj' || h === 'cnpj/cpf' || h === 'cnpj'], ['cliente', (h) => h === 'cliente'], ['valor_total', (h) => h === 'valor total'],
  ['iss', (h) => h === 'valor iss'], ['retido', (h) => h === 'retido'], ['pis', (h) => h === 'valor pis'], ['cofins', (h) => h === 'valor cofins'], ['csl', (h) => h === 'valor csl'],
  ['ir', (h) => h === 'valor ir'], ['inss', (h) => h === 'valor inss'], ['categorias', (h) => h === 'categorias'], ['cancelamento', (h) => h === 'data cancelamento'],
]
export function parseNfse(rows: Matriz): ResultadoLeitura<NfseImport> {
  const base: ResultadoLeitura<NfseImport> = { linhas: [], periodo: null, meses: {}, ignoradas: {} }
  const ign = (m: string) => { base.ignoradas[m] = (base.ignoradas[m] ?? 0) + 1 }
  const h0 = rows.findIndex((r, i) => i < 15 && (r ?? []).some((c) => normalizar(c) === 'valor total') && (r ?? []).some((c) => normalizar(c) === 'data emissao'))
  if (h0 < 0) return { ...base, erro: 'Cabeçalho não encontrado (esperadas as colunas “Data Emissão” e “Valor Total”). Confira se é o relatório “Serviços e NFS-e › Painel de NFS-e e Recibo” do Omie.' }
  const idx = colunas(rows, h0, DEF_NFSE)
  const faltando = (['data', 'numero', 'valor_total'] as const).filter((c) => idx[c] == null)
  if (faltando.length) return { ...base, erro: 'Colunas obrigatórias não encontradas no painel de NFS-e: Data Emissão, Número e Valor Total.' }
  const get = (r: unknown[], c: string) => (idx[c] != null ? r[idx[c]] : null)
  for (let i = h0 + 1; i < rows.length; i++) {
    const r = rows[i]
    if (linhaVazia(r)) continue
    const numero = texto(get(r, 'numero'))
    if (!numero) { ign('sem número da nota (linha de total)'); continue }
    base.linhas.push({
      numero, data_emissao: paraData(get(r, 'data') as never), situacao: texto(get(r, 'situacao')), contrato: texto(get(r, 'contrato')), os: texto(get(r, 'os')), rps: texto(get(r, 'rps')),
      cnpj: paraDocumento(get(r, 'cnpj') as never) ?? texto(get(r, 'cnpj')), cliente: texto(get(r, 'cliente')), valor_total: num(get(r, 'valor_total')), valor_iss: num(get(r, 'iss')), retido: texto(get(r, 'retido')),
      valor_pis: num(get(r, 'pis')), valor_cofins: num(get(r, 'cofins')), valor_csl: num(get(r, 'csl')), valor_ir: num(get(r, 'ir')), valor_inss: num(get(r, 'inss')),
      categorias: texto(get(r, 'categorias')), data_cancelamento: paraData(get(r, 'cancelamento') as never),
    })
  }
  if (!base.linhas.length) return { ...base, erro: 'Nenhuma NFS-e encontrada no arquivo.' }
  base.meses = mesesDe(base.linhas.map((l) => l.data_emissao))
  const m = Object.keys(base.meses)
  base.periodo = m.length === 1 ? m[0] : null
  return base
}

// ── NF-e (saída ou entrada) ──
const DEF_NFE: Achar = [
  ['tipo', (h) => h === 'tipo da nf e'], ['data', (h) => h === 'emissao'], ['situacao', (h) => h === 'situacao'], ['operacao', (h) => h === 'operacao'], ['numero', (h) => h === 'numero da nf e'],
  ['serie', (h) => h === 'serie'], ['cnpj', (h) => h.startsWith('cnpj/cpf')], ['cliente', (h) => h.startsWith('nome fantasia')], ['razao', (h) => h.startsWith('razao social')],
  ['valor', (h) => h === 'valor da nf e'], ['categorias', (h) => h === 'categorias'], ['icms', (h) => h === 'valor do icms'], ['pis', (h) => h === 'valor do pis'], ['cofins', (h) => h === 'valor do cofins'],
  ['natureza', (h) => h === 'natureza da operacao'], ['cancelamento', (h) => h === 'data do cancelamento'], ['uf', (h) => h === 'uf' || h.startsWith('estado')],
]
export function parseNfe(rows: Matriz): ResultadoLeitura<NfeImport> {
  const base: ResultadoLeitura<NfeImport> = { linhas: [], periodo: null, meses: {}, ignoradas: {}, tipo: null }
  const ign = (m: string) => { base.ignoradas[m] = (base.ignoradas[m] ?? 0) + 1 }
  const h0 = rows.findIndex((r, i) => i < 15 && (r ?? []).some((c) => normalizar(c) === 'valor da nf e') && (r ?? []).some((c) => normalizar(c) === 'numero da nf e'))
  if (h0 < 0) return { ...base, erro: 'Cabeçalho não encontrado (esperadas as colunas “Número da NF-e” e “Valor da NF-e”). Confira se é o relatório de NF-e de produtos (saída ou entrada) do Omie.' }
  const idx = colunas(rows, h0, DEF_NFE)
  if (idx.numero == null || idx.valor == null || idx.data == null) return { ...base, erro: 'Colunas obrigatórias não encontradas na NF-e: Emissão, Número da NF-e e Valor da NF-e.' }
  const get = (r: unknown[], c: string) => (idx[c] != null ? r[idx[c]] : null)
  const tipos = new Set<string>()
  for (let i = h0 + 1; i < rows.length; i++) {
    const r = rows[i]
    if (linhaVazia(r)) continue
    const numero = texto(get(r, 'numero'))
    if (!numero) { ign('sem número da NF-e (linha de total)'); continue }
    const t = normalizar(get(r, 'tipo')); const tipoLinha = t.startsWith('sai') ? 'saida' : t.startsWith('entr') ? 'entrada' : null
    if (tipoLinha) tipos.add(tipoLinha)
    base.linhas.push({
      tipo: tipoLinha, numero, serie: texto(get(r, 'serie')), data_emissao: paraData(get(r, 'data') as never), situacao: texto(get(r, 'situacao')), operacao: texto(get(r, 'operacao')), natureza: texto(get(r, 'natureza')),
      cnpj: paraDocumento(get(r, 'cnpj') as never) ?? texto(get(r, 'cnpj')), cliente: texto(get(r, 'cliente')) ?? texto(get(r, 'razao')), valor: num(get(r, 'valor')), categorias: texto(get(r, 'categorias')),
      valor_icms: num(get(r, 'icms')), valor_pis: num(get(r, 'pis')), valor_cofins: num(get(r, 'cofins')), data_cancelamento: paraData(get(r, 'cancelamento') as never),
      uf: texto(get(r, 'uf'))?.toUpperCase().slice(0, 2) ?? null,
    })
  }
  if (!base.linhas.length) return { ...base, erro: 'Nenhuma NF-e encontrada no arquivo.' }
  base.tipo = tipos.size === 0 ? null : tipos.size > 1 ? 'misto' : ([...tipos][0] as 'saida' | 'entrada')
  base.meses = mesesDe(base.linhas.map((l) => l.data_emissao))
  const m = Object.keys(base.meses)
  base.periodo = m.length === 1 ? m[0] : null
  return base
}

// ── Planilha exportada ──
export interface ResumoContabil {
  nfse_linhas: number; nfse_canceladas: number; nfse_canceladas_valor: number; total_nfse: number; implantacao: number; patrocinio: number; recorrencia: number; infoprodutos: number; multas: number
  iss: number; pis_retido: number; cofins_retido: number; csl_retido: number; ir_retido: number; inss_retido: number; sem_categoria: number; implantacao_manual: number; implantacao_notas: number; valores_faltando: string[]
  servicos_iss: number; produtos: number; nfse_manuais: number; nfse_manuais_valor: number; faturamento_geral: number; nfe_saida_linhas: number; nfe_entrada_linhas: number; remessas_comodato: number
  prefeitura_total: number | null; prefeitura_validado: boolean; prefeitura_diferenca: number | null
  rendimento_aplicacoes: number | null; descontos_obtidos: number | null; juros_multas_dre: number | null; credito_pis: number | null; credito_cofins: number | null
  rendimento_sugerido: number; juros_multas_sugerido: number; multas_recebidas_conta: number; multas_recebidas_valor: number; multas_recebidas_qtd: number; observacao: string | null
  pdd_nova: number; pdd_qtd_nova: number; pdd_baixa_pago: number; pdd_baixa_parcial: number; pdd_baixa_perda: number; pdd_ajuste: number; pdd_resultado: number; pdd_saldo: number; perdas_qtd: number; perdas_valor: number
}
export interface PddLinha { nota_fiscal: string | null; cliente: string; numero_contrato: string | null; vencimento: string; cruza: string; base: number; valor_a_receber: number; dias_hoje: number; situacao_pdd: string; recuperacao_judicial: boolean }
export interface PerdaLinha { situacao: string | null; nota_fiscal: string | null; cliente: string | null; previsao: string | null; valor_conta: number; valor_liquido: number | null; valor_a_receber: number; data_base: string; vencimento: string | null; dias: number | null; emissao: string | null; baixa: string; origem: string }
export interface MultaLinha { numero_documento: string | null; nota_fiscal: string | null; cliente: string | null; vencimento: string | null; ultimo_recebimento: string | null; valor_conta: number; impostos_retidos: number; valor_recebido: number; categoria: string | null; conta_corrente: string | null }
export interface NfseLinha extends NfseImport { implantacao: boolean; manual?: boolean }
export interface DadosContabeis { resumo: ResumoContabil; nfse: NfseLinha[]; saidas: NfeImport[]; entradas: NfeImport[]; pdd: PddLinha[]; perdas: PerdaLinha[]; multas: MultaLinha[] }

const sn = (b: boolean) => (b ? 'SIM' : 'NÃO')

/** Diferença menor que isto (R$) entre o total da Prefeitura e o das NFS-e é arredondamento e se desconsidera. */
export const TOLERANCIA_PREFEITURA = 0.1

/** NFS-e canceladas no Omie cujo valor é igual (dentro da tolerância) à diferença com a Prefeitura: provável nota cancelada só no Omie e ainda ativa na Prefeitura. */
export function canceladasIguaisADiferenca(nfse: Array<{ numero: string; valor_total: number | string; situacao: string | null; data_cancelamento: string | null; cliente: string | null }>, diferenca: number) {
  if (!(diferenca > TOLERANCIA_PREFEITURA)) return []
  return nfse.filter((n) => (n.data_cancelamento || /cancel/i.test(n.situacao ?? '')) && Math.abs(Number(n.valor_total) - diferenca) < TOLERANCIA_PREFEITURA)
}

/** As abas do fechamento, com os mesmos nomes e a mesma lógica do “Faturamento <mês>” do Financeiro. */
export function montarAbasContabeis(d: DadosContabeis): AbaXlsx[] {
  const r = d.resumo
  const totais = [
    { a: 'Faturamento Serviços - ISS', b: r.servicos_iss, c: 'Validado Fat. Serviços Prefeitura?', d: sn(r.prefeitura_validado) },
    { a: 'Implantação/SETUP', b: r.implantacao }, { a: 'Patrocínio de Eventos', b: r.patrocinio }, { a: 'Recorrência', b: r.recorrencia }, { a: 'Infoprodutos', b: r.infoprodutos },
    { a: 'Multas/Cancelamentos', b: r.multas, c: 'Não incide ISS, apenas tributado PIS e COFINS quando recebido.' },
    { a: 'Produtos', b: r.produtos },
    { a: 'Faturamento Geral', b: r.faturamento_geral },
    { a: '' },
    { a: 'Total do painel de NFS-e (não canceladas)', b: r.total_nfse }, { a: 'Total de serviços na Prefeitura', b: r.prefeitura_total }, { a: 'Diferença (Prefeitura − serviços)', b: r.prefeitura_diferenca, c: r.prefeitura_diferenca != null && Math.abs(r.prefeitura_diferenca) < TOLERANCIA_PREFEITURA ? 'Dentro da tolerância de R$ 0,10 (arredondamento)' : '' },
    { a: 'ISS', b: r.iss }, { a: 'PIS retido', b: r.pis_retido }, { a: 'COFINS retido', b: r.cofins_retido }, { a: 'CSLL retido', b: r.csl_retido }, { a: 'IR retido', b: r.ir_retido }, { a: 'INSS retido', b: r.inss_retido },
    { a: 'NFS-e canceladas (fora dos totais)', b: r.nfse_canceladas_valor, c: `${r.nfse_canceladas} nota(s)` },
    { a: 'Remessas em comodato (não são receita)', b: r.remessas_comodato },
  ]
  type Tot = (typeof totais)[number]
  const pdd = [
    ...d.pdd.map((p) => ({ nf: p.nota_fiscal, cliente: p.cliente, contrato: p.numero_contrato, venc: p.vencimento, cruza: p.cruza, base: p.base, receber: p.valor_a_receber, dias: p.dias_hoje, situacao: p.situacao_pdd, rj: p.recuperacao_judicial ? 'Recuperação judicial' : '' })),
    { nf: null, cliente: 'PDD DO MÊS (títulos que completaram 180 dias)', contrato: null, venc: null, cruza: null, base: null, receber: r.pdd_nova, dias: null, situacao: '', rj: '' },
    { nf: null, cliente: 'SUBTRAIR PDD ANTERIOR PAGA OU RECONHECIDA COMO PERDA', contrato: null, venc: null, cruza: null, base: null, receber: -(r.pdd_baixa_pago + r.pdd_baixa_parcial + r.pdd_baixa_perda), dias: null, situacao: '', rj: '' },
    { nf: null, cliente: 'RESULTADO', contrato: null, venc: null, cruza: null, base: null, receber: r.pdd_resultado, dias: null, situacao: r.pdd_resultado < 0 ? 'RESULTADO NEGATIVO' : '', rj: '' },
  ]
  const outras = [
    { a: 'Fonte DRE - Omie' }, { a: 'Rendimento de Aplicações', b: r.rendimento_aplicacoes ?? r.rendimento_sugerido }, { a: 'Descontos obtidos', b: r.descontos_obtidos }, { a: 'Juros e Multas recebidos', b: r.juros_multas_dre ?? r.juros_multas_sugerido },
    { a: '' }, { a: 'Fonte Recebimentos Apuração Fiscal - Data de recebimento - Omie' }, { a: 'Crédito Pis', b: r.credito_pis }, { a: 'Crédito Cofins', b: r.credito_cofins },
    { a: '' }, { a: 'Fonte - Contas a receber - Situação "Recebido" - último recebimento no mês - Categoria "Multas Contratuais - Cancelamentos" - valor recebido' }, { a: 'Multas recebidas (valor recebido)', b: r.multas_recebidas_valor },
  ]
  type Out = (typeof outras)[number]
  return [
    aba('Totais Faturamento', totais, [{ titulo: 'Descrição', valor: (x: Tot) => x.a, largura: 46 }, { titulo: 'Valor', valor: (x: Tot) => ('b' in x ? (x.b as number | null) : null), largura: 18 },
      { titulo: 'Observação', valor: (x: Tot) => ('c' in x ? (x.c as string) : null), largura: 56 }, { titulo: '', valor: (x: Tot) => ('d' in x ? (x.d as string) : null) }]),
    aba('PDD', pdd, [{ titulo: 'Nota Fiscal', valor: (x) => x.nf }, { titulo: 'Cliente', valor: (x) => x.cliente, largura: 52 }, { titulo: 'Contrato', valor: (x) => x.contrato }, { titulo: 'Vencimento', valor: (x) => x.venc },
      { titulo: 'Completa 180 dias em', valor: (x) => x.cruza }, { titulo: 'Base da PDD', valor: (x) => x.base }, { titulo: 'Valor a Receber', valor: (x) => x.receber }, { titulo: 'Dias de atraso hoje', valor: (x) => x.dias },
      { titulo: 'Situação da PDD', valor: (x) => x.situacao }, { titulo: 'Observação', valor: (x) => x.rj }]),
    aba('PERDAS', d.perdas, [{ titulo: 'Situação', valor: (x: PerdaLinha) => x.situacao }, { titulo: 'Nota Fiscal / Cupom Fiscal', valor: (x: PerdaLinha) => x.nota_fiscal }, { titulo: 'Cliente (Nome Fantasia)', valor: (x: PerdaLinha) => x.cliente, largura: 44 },
      { titulo: 'Previsão de Recebimento', valor: (x: PerdaLinha) => x.previsao }, { titulo: 'Valor da Conta', valor: (x: PerdaLinha) => x.valor_conta }, { titulo: 'Valor Líquido', valor: (x: PerdaLinha) => x.valor_liquido },
      { titulo: 'Valor a Receber', valor: (x: PerdaLinha) => x.valor_a_receber }, { titulo: 'data base', valor: (x: PerdaLinha) => x.data_base }, { titulo: 'Vencimento', valor: (x: PerdaLinha) => x.vencimento }, { titulo: 'dif', valor: (x: PerdaLinha) => x.dias },
      { titulo: 'Data de Emissão', valor: (x: PerdaLinha) => x.emissao }, { titulo: 'DATA DE LANÇAMENTO BAIXA CONTÁBIL', valor: (x: PerdaLinha) => x.baixa }]),
    aba('Outras infos. apuração PIS e CO', outras, [{ titulo: 'Informação', valor: (x: Out) => x.a, largura: 70 }, { titulo: 'Valor', valor: (x: Out) => ('b' in x ? (x.b as number | null) : null), largura: 16 }]),
    aba('servicos e nfs-e', d.nfse, [{ titulo: 'Data Emissão', valor: (x: NfseLinha) => x.data_emissao }, { titulo: 'Situação', valor: (x: NfseLinha) => x.situacao }, { titulo: 'Contrato', valor: (x: NfseLinha) => x.contrato }, { titulo: 'OS', valor: (x: NfseLinha) => x.os },
      { titulo: 'RPS', valor: (x: NfseLinha) => x.rps }, { titulo: 'Número', valor: (x: NfseLinha) => x.numero }, { titulo: 'CPF/CNPJ', valor: (x: NfseLinha) => x.cnpj, largura: 20 }, { titulo: 'Cliente', valor: (x: NfseLinha) => x.cliente, largura: 44 },
      { titulo: 'Valor Total', valor: (x: NfseLinha) => x.valor_total }, { titulo: 'Valor ISS', valor: (x: NfseLinha) => x.valor_iss }, { titulo: 'Retido', valor: (x: NfseLinha) => x.retido }, { titulo: 'Valor PIS', valor: (x: NfseLinha) => x.valor_pis },
      { titulo: 'Valor COFINS', valor: (x: NfseLinha) => x.valor_cofins }, { titulo: 'Valor CSL', valor: (x: NfseLinha) => x.valor_csl }, { titulo: 'Valor IR', valor: (x: NfseLinha) => x.valor_ir }, { titulo: 'Valor INSS', valor: (x: NfseLinha) => x.valor_inss },
      { titulo: 'Categorias', valor: (x: NfseLinha) => x.categorias, largura: 50 }, { titulo: 'Data Cancelamento', valor: (x: NfseLinha) => x.data_cancelamento }, { titulo: 'Implantação/SETUP', valor: (x: NfseLinha) => (x.implantacao ? 'SIM' : '') }, { titulo: 'Acrescentada à mão', valor: (x: NfseLinha) => (x.manual ? 'SIM' : '') }]),
    aba('Multas Recebidas', d.multas, [{ titulo: 'Número do Documento', valor: (x: MultaLinha) => x.numero_documento }, { titulo: 'Nota Fiscal / Cupom Fiscal', valor: (x: MultaLinha) => x.nota_fiscal }, { titulo: 'Cliente', valor: (x: MultaLinha) => x.cliente, largura: 44 },
      { titulo: 'Vencimento', valor: (x: MultaLinha) => x.vencimento }, { titulo: 'Último Recebimento', valor: (x: MultaLinha) => x.ultimo_recebimento }, { titulo: 'Valor da Conta', valor: (x: MultaLinha) => x.valor_conta },
      { titulo: 'Impostos Retidos', valor: (x: MultaLinha) => x.impostos_retidos }, { titulo: 'Valor Recebido', valor: (x: MultaLinha) => x.valor_recebido }, { titulo: 'Categoria', valor: (x: MultaLinha) => x.categoria, largura: 36 }, { titulo: 'Conta Corrente', valor: (x: MultaLinha) => x.conta_corrente }]),
    aba('Saídas - Produto', d.saidas, colunasNfe), aba('Entradas - Produto', d.entradas, colunasNfe),
  ]
}
const colunasNfe = [
  { titulo: 'Emissão', valor: (x: NfeImport) => x.data_emissao }, { titulo: 'Situação', valor: (x: NfeImport) => x.situacao }, { titulo: 'Operação', valor: (x: NfeImport) => x.operacao }, { titulo: 'Número da NF-e', valor: (x: NfeImport) => x.numero },
  { titulo: 'Série', valor: (x: NfeImport) => x.serie }, { titulo: 'CNPJ/CPF (Cliente ou Fornecedor)', valor: (x: NfeImport) => x.cnpj, largura: 22 }, { titulo: 'Nome', valor: (x: NfeImport) => x.cliente, largura: 44 }, { titulo: 'Valor da NF-e', valor: (x: NfeImport) => x.valor },
  { titulo: 'Categorias', valor: (x: NfeImport) => x.categorias, largura: 36 }, { titulo: 'Valor do ICMS', valor: (x: NfeImport) => x.valor_icms }, { titulo: 'Valor do PIS', valor: (x: NfeImport) => x.valor_pis }, { titulo: 'Valor do COFINS', valor: (x: NfeImport) => x.valor_cofins },
  { titulo: 'Natureza da Operação', valor: (x: NfeImport) => x.natureza, largura: 44 }, { titulo: 'Data do Cancelamento', valor: (x: NfeImport) => x.data_cancelamento },
]

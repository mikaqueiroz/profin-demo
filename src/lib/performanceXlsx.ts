// Análise de performance financeira dos clientes novos: leitura do relatório de tickets de retenção (HubSpot) e montagem da planilha exportada,
// com as mesmas 8 abas de “Análise Performance Financeira - Novos Clientes” (Dashboard, mercado, clientes com atraso, COHORT, situação financeira, base do CR, cancelados e tickets).
import { normalizar, paraData, type Matriz } from './omie'
import { aba, type AbaXlsx } from './exportXlsx'
import type { CohortLinha, ContratoInativo, PerformanceCliente, PerformanceResumo, TicketRetencao, TituloCR } from '@/data/performance'

const texto = (v: unknown): string | null => { if (v == null) return null; const s = String(v).trim(); return s && s !== 'undefined' ? s : null }

// ── Tickets do pipeline de Retenção (relatório do HubSpot) ──
export interface ResultadoTickets { linhas: TicketRetencao[]; erro?: string; pipelines: Record<string, number> }
export function parseTickets(rows: Matriz): ResultadoTickets {
  const vazio: ResultadoTickets = { linhas: [], pipelines: {} }
  const h0 = rows.findIndex((r, i) => i < 15 && (r ?? []).some((c) => normalizar(c) === 'ticket id'))
  if (h0 < 0) return { ...vazio, erro: 'Cabeçalho não encontrado (esperada a coluna “Ticket ID”). Confira se é a exportação de tickets do HubSpot.' }
  const head = (rows[h0] ?? []).map(normalizar)
  const col = (f: (h: string) => boolean) => head.findIndex(f)
  const idx = {
    id: col((h) => h === 'ticket id'), nome: col((h) => h === 'nome do ticket'), pipeline: col((h) => h === 'pipeline'), status: col((h) => h === 'status do ticket'),
    criado: col((h) => h.startsWith('data de criacao')), prioridade: col((h) => h === 'prioridade'), dono: col((h) => h.startsWith('proprietario')), fonte: col((h) => h === 'fonte'), atividade: col((h) => h.startsWith('data da ultima atividade')),
  }
  if (idx.id < 0 || idx.nome < 0) return { ...vazio, erro: 'Colunas obrigatórias não encontradas: Ticket ID e Nome do ticket.' }
  const g = (r: unknown[], i: number) => (i >= 0 ? r[i] : null)
  const out: ResultadoTickets = { linhas: [], pipelines: {} }
  const vistos = new Set<string>()
  for (let i = h0 + 1; i < rows.length; i++) {
    const r = rows[i]
    if (!r || r.every((c) => c == null || String(c).trim() === '')) continue
    const id = texto(g(r, idx.id))
    if (!id || vistos.has(id)) continue
    vistos.add(id)
    const pipeline = texto(g(r, idx.pipeline))
    out.pipelines[pipeline ?? 'sem pipeline'] = (out.pipelines[pipeline ?? 'sem pipeline'] ?? 0) + 1
    out.linhas.push({ ticket_id: id, nome: texto(g(r, idx.nome)) ?? '', pipeline, status: texto(g(r, idx.status)), criado_em: paraData(g(r, idx.criado) as never), prioridade: texto(g(r, idx.prioridade)), proprietario: texto(g(r, idx.dono)), fonte: texto(g(r, idx.fonte)), ultima_atividade: paraData(g(r, idx.atividade) as never) })
  }
  if (!out.linhas.length) return { ...out, erro: 'Nenhum ticket encontrado no arquivo.' }
  return out
}

// ── Exportação ──
/** Percentual de empresas (Brasil e logística) com pendência/protesto e com pedido de recuperação judicial: série de mercado que acompanha a análise. */
export const MERCADO_FINANCEIRO: Array<{ ano: number; brPend: number; brRj: number; logPend: number; logRj: number }> = [
  { ano: 2016, brPend: 0.118, brRj: 0.0032, logPend: 0.142, logRj: 0.0042 }, { ano: 2017, brPend: 0.111, brRj: 0.0027, logPend: 0.131, logRj: 0.0035 }, { ano: 2018, brPend: 0.115, brRj: 0.0029, logPend: 0.138, logRj: 0.0038 },
  { ano: 2019, brPend: 0.104, brRj: 0.0023, logPend: 0.125, logRj: 0.0031 }, { ano: 2020, brPend: 0.098, brRj: 0.0021, logPend: 0.118, logRj: 0.0028 }, { ano: 2021, brPend: 0.112, brRj: 0.0019, logPend: 0.135, logRj: 0.0025 },
  { ano: 2022, brPend: 0.128, brRj: 0.0024, logPend: 0.152, logRj: 0.0032 }, { ano: 2023, brPend: 0.149, brRj: 0.0039, logPend: 0.176, logRj: 0.0051 }, { ano: 2024, brPend: 0.162, brRj: 0.0048, logPend: 0.189, logRj: 0.0062 },
  { ano: 2025, brPend: 0.155, brRj: 0.0044, logPend: 0.181, logRj: 0.0058 },
]

export interface DadosPerformance {
  resumo: PerformanceResumo
  clientes: PerformanceCliente[]
  cohort: CohortLinha[]
  titulos: TituloCR[]
  inativos: ContratoInativo[]
  tickets: TicketRetencao[]
  /** hoje (AAAA-MM-DD): a data de “títulos em atraso” e a referência do dashboard */
  hoje: string
  minimo: number
}

const dataBR = (d: string | null | undefined) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '')
const mesAbrev = (d: string) => new Date(`${d.slice(0, 7)}-15T12:00:00`).toLocaleDateString('pt-BR', { month: 'short', year: '2-digit' })
const mesCurto = (d: string) => new Date(`${d.slice(0, 7)}-15T12:00:00`).toLocaleDateString('pt-BR', { month: 'short', year: 'numeric' }).replace('.', '').replace(' de ', '/')
const r2 = (n: number) => Math.round(n * 100) / 100
const r4 = (n: number) => Math.round(n * 10000) / 10000
const sim = (b: boolean) => (b ? 'Sim' : 'Não')
const comAtraso = (c: PerformanceCliente) => c.qtd_atrasos > 0 || c.situacao_contrato === 'Cancelado' || c.situacao_contrato === 'Suspenso'

type Celula = string | number | null
/** Aba a partir de uma matriz: a primeira linha vira o cabeçalho (assim títulos e blocos do dashboard ficam como na planilha). */
function abaMatriz(nome: string, m: Celula[][], larguras: number[] = []): AbaXlsx {
  const n = Math.max(...m.map((l) => l.length))
  return aba(nome, m.slice(1), Array.from({ length: n }, (_, i) => ({ titulo: String(m[0][i] ?? ''), valor: (l: Celula[]) => l[i] ?? null, largura: larguras[i] ?? 16 })))
}
const linha = (n: number, ...vals: Array<[number, Celula]>): Celula[] => { const l: Celula[] = Array(n).fill(null); for (const [i, v] of vals) l[i] = v; return l }

const rotuloSaude = (v: number | null) => (v == null ? '' : v < 0.5 ? 'Crítico - Baixo Engajamento' : v < 0.7 ? 'Atenção - Engajamento moderado' : 'Saudável')
const rotuloTaxa = (v: number | null) => (v == null ? '' : v < 0.25 ? 'Baixa' : v < 0.5 ? 'Moderada' : 'Alta')
const rotuloChurn = (v: number | null) => (v == null ? '' : v >= 0.5 ? 'Alerta: Monitorar' : v >= 0.25 ? 'Atenção' : 'Controlado')
const rotuloRisco = (v: number | null) => (v == null ? '' : v >= 0.5 ? 'Alta exposição' : v >= 0.25 ? 'Exposição moderada' : 'Baixa exposição/risco controlado')

export function montarAbasPerformance(d: DadosPerformance): AbaXlsx[] {
  const r = d.resumo
  const lista = d.clientes.filter(comAtraso)
  const periodo = `${mesCurto(r.inicio).toUpperCase()} – ${mesCurto(r.fim).toUpperCase()}`
  const periodoMin = `${mesCurto(r.inicio).toLowerCase()} – ${mesCurto(r.fim).toLowerCase()}`
  const refBR = dataBR(new Date(Date.parse(`${r.fim.slice(0, 10)}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10))

  // ── Dashboard ──
  const comHs = d.clientes.filter((c) => c.hs != null)
  const saude = comHs.length ? r4(comHs.reduce((s, c) => s + (c.hs as number), 0) / comHs.length / 100) : null
  const nAtraso = d.clientes.filter((c) => c.qtd_atrasos > 0).length
  const churn = nAtraso ? r4(lista.filter((c) => c.risco_churn === 'Alto' || c.risco_churn === 'Médio').length / nAtraso) : null
  const risco = nAtraso ? r4(lista.filter((c) => c.risco_financeiro === 'Alto' || c.risco_financeiro === 'Médio').length / nAtraso) : null
  const taxa = r.novos ? r4(nAtraso / r.novos) : null
  const N = 17
  const dash: Celula[][] = [
    linha(N, [0, `  DASHBOARD — PERFORMANCE FINANCEIRA  |  NOVOS CLIENTES ${periodo}`]),
    linha(N, [0, `  Referência: ${refBR}   |   Fonte: cohort + contas a receber do ProFin   |   Período: ${periodoMin}`]),
    linha(N),
    linha(N, [1, 'NOVOS CLIENTES NO PERÍODO'], [4, 'CONTRATOS CANCELADOS'], [7, 'SAÚDE DO CLIENTE'], [10, 'RADAR RISCO CHURN']),
    linha(N, [1, r.novos], [4, r.cancelados], [7, saude], [10, churn]),
    linha(N, [1, `Cohort ${periodoMin}${r.suspensos ? `; ${r.suspensos} suspenso(s)` : ''}`], [7, rotuloSaude(saude)], [10, rotuloChurn(churn)]),
    linha(N),
    linha(N, [1, 'COM ATRASO NO PERÍODO'], [4, 'VALOR TOTAL EM ABERTO'], [7, 'TAXA DE INADIMPLÊNCIA'], [10, 'RADAR RISCO FINANCEIRO']),
    linha(N, [1, nAtraso], [4, r2(r.valor_aberto)], [7, taxa], [10, risco]),
    linha(N, [7, rotuloTaxa(taxa)], [10, rotuloRisco(risco)]),
    linha(N),
    linha(N, [1, '  RELAÇÃO DE CLIENTES COM ATRASO — ANÁLISE DETALHADA'], [10, 'RADAR PARA ATUAÇÃO'], [14, 'SAÍDAS']),
    ['', 'Nome Fantasia', 'Cohort de Entrada', 'Qtd. Atrasos', 'Em Aberto', 'Valor em Aberto', 'Status dos Títulos', 'Média Dias em Atraso', 'Cancelado?', 'CICLO DE VIDA', 'HS', 'Risco Financeiro', 'Risco de Churn (Sintético)', 'Motivo Inadimplência', 'Responsável', 'Ação Recomendada', 'Ação praticada?'],
    ...lista.map((c): Celula[] => ['', c.cliente, mesAbrev(c.cohort), c.qtd_atrasos, c.qtd_aberto, r2(c.valor_aberto), c.status_titulos ?? (c.qtd_atrasos ? '' : '-'), c.media_dias_atraso, c.situacao_contrato === 'Cancelado' ? 'Sim' : 'Não',
      c.ciclo_vida ?? '-', c.hs == null ? null : r2(c.hs / 100), c.risco_financeiro ?? '', c.risco_churn ?? '', c.motivo ?? '-', c.responsavel ?? '-', c.acao_recomendada ?? c.acao_sugerida ?? '-', sim(c.acao_praticada)]),
  ]

  // ── Comportamento financeiro de mercado ──
  const mercado: Celula[][] = [
    [null, 'Brasil Total (Todos os Segmentos)', 'Brasil Total (Todos os Segmentos)', 'Segmento de Logística & Transportes', 'Segmento de Logística & Transportes'],
    ['Ano', '% PJ com Pendência / Protesto', '% PJ que Solicitou Recuperação Judicial', '% Logística com Pendência / Protesto', '% Logística que Solicitou Recuperação Judicial'],
    ...MERCADO_FINANCEIRO.map((m): Celula[] => [m.ano, m.brPend, m.brRj, m.logPend, m.logRj]),
  ]

  // ── Clientes com atraso ──
  const analise = (c: PerformanceCliente) => (c.risco_churn === 'Alto' ? 'Sim — Alto Risco' : c.risco_churn === 'Médio' ? 'Sim — Médio Risco' : c.risco_churn === 'Baixo' ? 'Não — Baixo Risco' : '')
  const atraso: Celula[][] = [
    [`NOVOS CLIENTES (${periodo}) — ANÁLISE DE INADIMPLÊNCIA E RISCO FINANCEIRO`],
    [`Apenas novos contratos do cohort  |  Total com atraso: ${nAtraso} de ${r.novos} clientes  |  Cancelados: ${r.cancelados}`],
    ['Nome Fantasia', 'Cohort de Entrada', 'Qtd. Títulos Atrasados no Período', 'Valor Total em Aberto (R$)', 'Status dos Títulos', 'Análise de Crédito / Risco de Churn', 'Contrato Cancelado?', 'Títulos Pagos c/ Atraso', 'Média Dias em Atraso', 'VERIFICAR IMPLANTAÇÃO'],
    ...d.clientes.filter((c) => c.qtd_atrasos > 0).map((c): Celula[] => [c.cliente, mesAbrev(c.cohort), c.qtd_atrasos, r2(c.valor_aberto), c.status_titulos ?? '', analise(c), c.situacao_contrato === 'Cancelado' ? 'Sim' : 'Não', c.qtd_atrasos - c.qtd_aberto, c.media_dias_atraso, c.ciclo_vida === 'Implantação' ? 'Sim' : '']),
  ]

  // ── COHORT: faturado no mês de vida ÷ MRR ──
  const maxM = Math.max(1, ...d.cohort.map((c) => c.faturado.length))
  const razao = (grupo: CohortLinha[], k: number): number | null => { const g = grupo.filter((c) => c.faturado.length > k && c.mrr > 0); const mrr = g.reduce((s, c) => s + Number(c.mrr), 0); return mrr > 0 ? r2(g.reduce((s, c) => s + Number(c.faturado[k]), 0) / mrr) : null }
  const linhaCoh = (nome: string, g: CohortLinha[], extra: Celula[]): Celula[] => [nome, r2(g.reduce((s, c) => s + Number(c.mrr), 0)), ...Array.from({ length: maxM }, (_, k) => razao(g, k)), ...extra]
  const cohorts = [...new Set(d.cohort.map((c) => c.cohort))].sort()
  const coh: Celula[][] = [
    ['Cohort', 'MRR inicial', ...Array.from({ length: maxM }, (_, k) => `M${k}`), 'Situação', 'Nº de inadimplência'],
    linhaCoh('Total', d.cohort, ['', null]),
    ...cohorts.flatMap((co) => {
      const g = d.cohort.filter((c) => c.cohort === co)
      return [linhaCoh(mesAbrev(co), g, ['', null]), ...g.map((c) => linhaCoh(c.cliente, [c], [c.qtd_atrasos === 0 ? 'ADIMPLENTE' : '', c.qtd_atrasos || null]))]
    }),
    [],
    ['Como ler: Mk = valor faturado (títulos operacionais emitidos) no k-ésimo mês desde a entrada ÷ MRR do cliente; M0 é o mês de entrada. Acima de 1 há implantação, reajuste ou cobrança extra; abaixo de 1, entrada no meio do mês, desconto ou cancelamento.'],
  ]

  // ── Situação financeira ──
  const situ: Celula[][] = [
    ['#', 'Cohort', 'Cliente', 'Adimplente?', 'Títulos Atrasados (Total)', 'Títulos Pagos em Atraso', `Títulos Em Atraso (${dataBR(d.hoje)})`],
    ...d.clientes.map((c, i): Celula[] => [i + 1, mesAbrev(c.cohort), c.cliente, c.qtd_atrasos === 0 ? 'Sim' : 'Não', c.qtd_atrasos, c.qtd_atrasos - c.qtd_aberto, c.qtd_aberto]),
    [],
    [null, null, 'Adimplentes', d.clientes.filter((c) => c.qtd_atrasos === 0).length, d.clientes.length ? r4(d.clientes.filter((c) => c.qtd_atrasos === 0).length / d.clientes.length) : null],
  ]

  return [
    abaMatriz('Dashboard', dash, [4, 34, 18, 12, 14, 16, 36, 16, 14, 18, 8, 16, 22, 36, 18, 44, 16]),
    abaMatriz('Comportamento Financeiro de Mer', mercado, [10, 30, 34, 34, 38]),
    abaMatriz('Clientes com Atraso', atraso, [40, 16, 22, 22, 40, 30, 20, 20, 20, 22]),
    abaMatriz('COHORT', coh, [54, 14, ...Array(maxM).fill(8), 16, 20]),
    abaMatriz('Base finanças - CR', [
      ['Situação', 'Nota Fiscal / Cupom Fiscal', 'Cliente (Nome Fantasia)', 'Cohort', 'Vencimento', 'Último Recebimento', 'Valor Líquido', 'Categoria', 'Contrato'],
      ...d.titulos.map((t): Celula[] => [t.situacao, t.nota_fiscal, t.cliente, mesAbrev(t.cohort), t.vencimento, t.ultimo_recebimento, t.valor_liquido == null ? null : r2(Number(t.valor_liquido)), t.categoria, t.numero_contrato]),
    ], [26, 20, 44, 12, 14, 18, 16, 50, 16]),
    abaMatriz('Situação Financeira', situ, [6, 14, 52, 14, 24, 22, 26]),
    abaMatriz('Cancelados e suspensos', [
      ['Situação', 'N° do Contrato', 'Cliente (Nome Fantasia)', 'CNPJ', 'Dia de Faturamento', 'Vigência Inicial', 'Vigência Final', 'Valor Total dos Serviços', 'Tipo de Faturamento', 'Vendedor', 'Observações'],
      ...d.inativos.map((c): Celula[] => [c.situacao, c.numero, c.cliente, c.cnpj, c.dia_faturamento, c.vigencia_inicial, c.vigencia_final, r2(Number(c.valor_mensal)), c.tipo_faturamento, c.vendedor, c.observacoes]),
    ], [12, 16, 44, 18, 12, 14, 14, 18, 22, 28, 60]),
    abaMatriz('Tickets pipeline retenção', [
      ['Ticket ID', 'Nome do ticket', 'Pipeline', 'Status do ticket', 'Data de criação', 'Prioridade', 'Proprietário do ticket', 'Fonte', 'Data da última atividade'],
      ...d.tickets.map((t): Celula[] => [t.ticket_id, t.nome, t.pipeline, t.status, t.criado_em, t.prioridade, t.proprietario, t.fonte, t.ultima_atividade]),
    ], [16, 50, 14, 44, 16, 12, 28, 14, 20]),
    aba('Planilha de trabalho', d.clientes, [
      { titulo: 'SISTEMA · Nome fantasia', valor: (c: PerformanceCliente) => c.cliente, largura: 36 }, { titulo: 'SISTEMA · CNPJ', valor: (c: PerformanceCliente) => c.cnpj }, { titulo: 'SISTEMA · Cohort de entrada', valor: (c: PerformanceCliente) => c.cohort.slice(0, 7) },
      { titulo: 'SISTEMA · MRR', valor: (c: PerformanceCliente) => c.mrr }, { titulo: 'SISTEMA · Qtd. atrasos', valor: (c: PerformanceCliente) => c.qtd_atrasos }, { titulo: 'SISTEMA · Atrasos acima de 5 dias', valor: (c: PerformanceCliente) => c.atrasos_acima_5d },
      { titulo: 'SISTEMA · Em aberto', valor: (c: PerformanceCliente) => c.qtd_aberto }, { titulo: 'SISTEMA · Valor em aberto', valor: (c: PerformanceCliente) => c.valor_aberto }, { titulo: 'SISTEMA · Status dos títulos', valor: (c: PerformanceCliente) => c.status_titulos ?? '', largura: 36 },
      { titulo: 'SISTEMA · Média de dias em atraso', valor: (c: PerformanceCliente) => c.media_dias_atraso }, { titulo: 'SISTEMA · Contrato', valor: (c: PerformanceCliente) => c.situacao_contrato ?? '' },
      { titulo: `SISTEMA · Crítico (${d.minimo}+ atrasos > 5 dias)`, valor: (c: PerformanceCliente) => (c.critico ? 'Sim' : '') },
      { titulo: 'ANALISTA · Ciclo de vida', valor: (c: PerformanceCliente) => c.ciclo_vida ?? '' }, { titulo: 'ANALISTA · HS (%)', valor: (c: PerformanceCliente) => c.hs }, { titulo: 'ANALISTA · Risco financeiro', valor: (c: PerformanceCliente) => c.risco_financeiro ?? '' },
      { titulo: 'ANALISTA · Risco de churn (calculado)', valor: (c: PerformanceCliente) => c.risco_churn ?? '' }, { titulo: 'ANALISTA · Motivo da inadimplência', valor: (c: PerformanceCliente) => c.motivo ?? '', largura: 34 },
      { titulo: 'SAÍDAS · Responsável', valor: (c: PerformanceCliente) => c.responsavel ?? '' }, { titulo: 'SAÍDAS · Ação recomendada', valor: (c: PerformanceCliente) => c.acao_recomendada ?? c.acao_sugerida ?? '', largura: 40 },
      { titulo: 'SAÍDAS · Ação praticada?', valor: (c: PerformanceCliente) => (c.acao_praticada ? 'Sim' : 'Não') },
    ]),
  ]
}

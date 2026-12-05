// Planilha de importação de ordens de serviço do Omie (modelo Omie_Ordens_Servico v1.3.2) gerada a partir das implantações a faturar do ProFin: uma OS por implantação, com um item (o serviço IMPLANTACAO, SRV00010).
// O arquivo segue a MESMA ordem de colunas do modelo: dicas na linha 4, títulos na linha 5 e dados da linha 6 em diante (coluna A vazia).
import { COLUNAS_OS_OMIE } from './omieOsModelo'
import { CAMPOS_OMIE, type ValoresOmie } from './omieCampos'

export const SRV_IMPLANTACAO = 'SRV00010'
export interface ImplantacaoOs { id: number; contrato: string; cnpj: string; cliente: string | null; tipo: string; modulo: string | null; valor: number; faturar_em: string; observacao: string | null }
export interface ContratoOs { numero: string; vendedor: string | null; dia_faturamento: number | null; projeto_omie: string | null }
export interface ExtrasOs { padroes: ValoresOmie; porContrato: Record<string, ValoresOmie>; porServico: Record<string, ValoresOmie>; porSrv?: Record<string, ValoresOmie> }
export interface ResultadoOsOmie { cabecalho: string[]; linhas: Array<Array<string | number>>; /** o código de integração de cada OS (IMPL-id) */ chaves: string[]; total: number; valor: number; avisos: string[] }

const cnpjFmt = (c: string) => { const d = (c ?? '').replace(/\D/g, ''); return d.length === 14 ? d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5') : d.length === 11 ? d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : c }
const indice = (inicio: string) => COLUNAS_OS_OMIE.findIndex((c) => c.titulo.startsWith(inicio))
const tipoCampo = (chave: string) => CAMPOS_OMIE.find((c) => c.key === chave)?.tipo
const celula = (chave: string, v: string): string | number => (tipoCampo(chave) === 'numero' && v !== '' && !Number.isNaN(Number(v.replace(',', '.'))) ? Number(v.replace(',', '.')) : v)
/** Previsão de faturamento: o mês escolhido, no dia de vencimento da cobrança do contrato (ou o dia de faturamento; 1 se não houver; nunca passa do último dia do mês). */
export function previsaoOs(mes: string, dia: number | null): string {
  const [a, m] = mes.split('-').map(Number); const ultimo = new Date(a, m, 0).getDate()
  const d = Math.min(Math.max(dia ?? 1, 1), ultimo)
  return `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${a}`
}

/** Dia de vencimento da cobrança (tipo “Fixar dia do mês” e dia de 1 a 31, dos dados do Omie do contrato); sem isso, vale o dia de faturamento do contrato. */
export function diaVencimento(tipo: string, dias: string): number | null {
  const n = Number(String(dias ?? '').trim())
  if (!Number.isInteger(n) || n < 1 || n > 31) return null
  return !tipo || /fixar dia/i.test(tipo) ? n : null
}

/** Uma OS por implantação. Vale, nos campos do Omie: exceção do serviço no contrato > padrão por serviço (SRV00010) > exceção do contrato > padrão geral. */
export function montarOrdensServicoOmie(impls: ImplantacaoOs[], contratos: ContratoOs[], extras: ExtrasOs): ResultadoOsOmie {
  const porContrato = new Map(contratos.map((c) => [c.numero, c] as const))
  const cabecalho = COLUNAS_OS_OMIE.map((c) => c.titulo)
  const col = {
    codInt: indice('Código de Integração'), cliente: indice('Cliente'), previsao: indice('Previsão de Faturamento'), parcelas: indice('Número de Parcelas'), vendedor: indice('Vendedor'), projeto: indice('Projeto'),
    categoria: indice('Categoria *'), conta: indice('Conta Corrente'), contrato: indice('Nº do Contrato de Venda'), contato: indice('Contato'), dadosNf: indice('Dados Adicionais para a Nota Fiscal'), obs: indice('Observações'),
    recibo: indice('Enviar um Recibo'), linkNfse: indice('Enviar o Link da NFS-e'), boleto: indice('Enviar também o Boleto'), linkCob: indice('Enviar também o Link de Cobrança'), pix: indice('Enviar também o Pix'), emails: indice('Utilizar os seguintes'),
    codItem: indice('Código de Integração do Item'), tributacao: indice('Tributação do Serviço'), codMun: indice('Código do Serviço Municipal'), lc116: indice('Código do Serviço LC116'), nbs: indice('Código NBS'),
    qtd: indice('Quantidade'), unit: indice('Valor Unitário'), semCr: indice('Não gerar conta a receber'), descricao: indice('Descrição do Serviço'), catItem: indice('Categoria do Item'),
  }
  const faltam = new Set<string>(); const avisos: string[] = []
  const linhas = impls.map((i) => {
    const c = porContrato.get(i.contrato)
    const val = (chave: string): string => {
      const v = extras.porServico[`${i.contrato}|${SRV_IMPLANTACAO}`]?.[chave] ?? extras.porSrv?.[SRV_IMPLANTACAO]?.[chave] ?? extras.porContrato[i.contrato]?.[chave] ?? extras.padroes[chave]
      return v == null ? '' : String(v)
    }
    const l: Array<string | number> = COLUNAS_OS_OMIE.map(() => '')
    const set = (idx: number, v: string | number) => { if (idx >= 0) l[idx] = v }
    const desc = `Implantação${i.modulo && i.modulo !== 'Implantação' ? ` · ${i.modulo}` : ''} · contrato ${i.contrato}`
    set(col.codInt, `IMPL-${i.id}`); set(col.cliente, cnpjFmt(i.cnpj)); set(col.previsao, previsaoOs(i.faturar_em, diaVencimento(val('tipo_vencimento'), val('dias_vencimento')) ?? c?.dia_faturamento ?? null)); set(col.parcelas, 1)
    set(col.vendedor, c?.vendedor ?? ''); set(col.projeto, c?.projeto_omie ?? ''); set(col.categoria, val('categoria')); set(col.conta, val('conta_corrente')); set(col.contrato, i.contrato)
    set(col.contato, val('contato')); set(col.dadosNf, val('dados_nf') || desc); set(col.obs, i.observacao ?? '')
    set(col.recibo, val('enviar_recibo')); set(col.linkNfse, val('enviar_link_nfse')); set(col.boleto, val('enviar_boleto')); set(col.linkCob, val('enviar_link_cobranca')); set(col.pix, val('enviar_pix')); set(col.emails, val('emails'))
    set(col.codItem, `IMPL-${i.id}-1`); set(col.tributacao, val('tributacao')); set(col.codMun, val('cod_servico_municipal')); set(col.lc116, val('cod_lc116')); set(col.nbs, val('nbs'))
    set(col.qtd, 1); set(col.unit, i.valor); set(col.semCr, 'Não'); set(col.descricao, desc); set(col.catItem, val('categoria_item') || val('categoria'))
    // alíquotas e retenções do serviço (ISS, PIS, COFINS, CSLL, IR, INSS)
    for (const t of ['ISS', 'PIS', 'COFINS', 'CSLL', 'IR', 'INSS']) {
      const a = COLUNAS_OS_OMIE.findIndex((x) => x.titulo.replace(/\s+/g, ' ') === `% Alíquota do ${t}`); const r = COLUNAS_OS_OMIE.findIndex((x) => x.titulo === `Reter ${t}`)
      set(a, celula(`aliq_${t.toLowerCase()}`, val(`aliq_${t.toLowerCase()}`))); set(r, val(`reter_${t.toLowerCase()}`))
    }
    for (const [chave, rotulo, v] of [['categoria', 'Categoria', l[col.categoria]], ['conta_corrente', 'Conta corrente', l[col.conta]], ['tributacao', 'Tributação do serviço', l[col.tributacao]], ['cod_servico_municipal', 'Código do serviço municipal', l[col.codMun]], ['cod_lc116', 'Código LC 116', l[col.lc116]]] as const) if (v === '') faltam.add(rotulo + (chave === 'conta_corrente' ? ' (Padrões do Omie)' : ''))
    return l
  })
  if (faltam.size) avisos.push(`Obrigatórios do Omie sem valor (defina em “Padrões do Omie”, no padrão por serviço da implantação ou no contrato): ${[...faltam].join(', ')}.`)
  const semCnpj = impls.filter((i) => !(i.cnpj ?? '').replace(/\D/g, '')).length
  if (semCnpj) avisos.push(`${semCnpj} implantação(ões) sem CNPJ do cliente: a linha não importa.`)
  return { cabecalho, linhas, chaves: impls.map((i) => `IMPL-${i.id}`), total: impls.length, valor: Math.round(impls.reduce((s, i) => s + i.valor, 0) * 100) / 100, avisos }
}

/** Baixa o arquivo no mesmo formato do modelo: dicas na linha 4, títulos na linha 5, dados a partir da linha 6 (coluna A vazia). */
export async function baixarOrdensServicoOmie(r: ResultadoOsOmie, nome: string) {
  const XLSX = await import('xlsx')
  const aoa: Array<Array<string | number>> = [[''], [''], [''], ['', ...COLUNAS_OS_OMIE.map((c) => c.dica)], ['', ...r.cabecalho], ...r.linhas.map((l) => ['', ...l])]
  const ws = XLSX.utils.aoa_to_sheet(aoa)
  ws['!cols'] = [{ wch: 2 }, ...COLUNAS_OS_OMIE.map((c) => ({ wch: Math.min(40, Math.max(14, c.titulo.length)) }))]
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Omie_Ordens_Servico')
  XLSX.writeFile(wb, nome)
}

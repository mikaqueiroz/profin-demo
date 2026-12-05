import { useState } from 'react'
import { Download } from 'lucide-react'
import { Button } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { exportarXlsxAbas, aba } from '@/lib/exportXlsx'
import { competenciaLabel } from '@/lib/format'
import { getBaseInadimplencia, getFechamentoMatriz, getNfCancelamentos, getReversaoSerie, getSegmentacao, type BaseInadimplenciaLinha } from '@/data/fechamento'
import { LINHAS_RESUMO } from './Indicadores'

const FONTE_ROTULO: Record<string, string> = {
  fechado: 'Fechado (números congelados)', fechado_sem_detalhe: 'Fechado antes deste conjunto de indicadores (recalculado agora)',
  parcial: 'Mês em andamento (muda até o fechamento)', reconstruido: 'Reconstruído pelos títulos importados',
}

const COLUNAS_BASE = [
  { titulo: 'Nº do contrato', valor: (l: BaseInadimplenciaLinha) => l.numero_contrato },
  { titulo: 'Situação do contrato', valor: (l: BaseInadimplenciaLinha) => l.situacao_contrato },
  { titulo: 'CNPJ', valor: (l: BaseInadimplenciaLinha) => l.cnpj },
  { titulo: 'Cliente', valor: (l: BaseInadimplenciaLinha) => l.cliente, largura: 40 },
  { titulo: 'Data do contrato', valor: (l: BaseInadimplenciaLinha) => l.data_contrato },
  { titulo: 'Quarter', valor: (l: BaseInadimplenciaLinha) => l.quarter },
  { titulo: 'Carteira', valor: (l: BaseInadimplenciaLinha) => l.carteira },
  { titulo: 'Meses desde a assinatura', valor: (l: BaseInadimplenciaLinha) => l.meses_assinatura },
  { titulo: 'Valor total vencido', valor: (l: BaseInadimplenciaLinha) => l.valor_vencido },
  { titulo: 'Quantidade vencidos', valor: (l: BaseInadimplenciaLinha) => l.qtd_vencidos },
  { titulo: 'Faturado em aberto', valor: (l: BaseInadimplenciaLinha) => l.qtd_faturado_aberto },
  { titulo: 'Faturado total', valor: (l: BaseInadimplenciaLinha) => l.qtd_faturado_total },
  { titulo: 'Média de atraso (dias)', valor: (l: BaseInadimplenciaLinha) => l.media_atraso_dias },
  { titulo: 'Motivo', valor: (l: BaseInadimplenciaLinha) => l.motivo, largura: 42 },
]

/** Baixa um Excel com tudo do fechamento do mês: indicadores, base de inadimplência, segmentação, motivos do atraso e cancelamentos de NF. */
export async function exportarFechamentoMes(competencia: string) {
  const ini = `${competencia.slice(0, 7)}-01`
  const [matriz, base, seg, rev, nfs] = await Promise.all([
    getFechamentoMatriz(ini, 1), getBaseInadimplencia(ini), getSegmentacao(ini), getReversaoSerie(ini, 1), getNfCancelamentos(),
  ])
  const m = matriz.find((x) => x.competencia.slice(0, 7) === ini.slice(0, 7)) ?? matriz[matriz.length - 1]
  const resumo: Array<{ indicador: string; valor: string | number | null; unidade: string }> = [
    { indicador: 'Competência', valor: competenciaLabel(ini), unidade: '' },
    { indicador: 'Data de corte', valor: m?.data_corte ?? null, unidade: '' },
    { indicador: 'Situação dos números', valor: m ? (FONTE_ROTULO[m.fonte] ?? m.fonte) : null, unidade: '' },
    ...(m ? LINHAS_RESUMO.map((l) => ({ indicador: l.nome, valor: l.valor(m) ?? null, unidade: l.unidade })) : []),
    ...(m?.contratos ? [
      { indicador: 'Contratos ativos', valor: m.contratos.ativos, unidade: 'qtd' },
      { indicador: 'Contratos suspensos', valor: m.contratos.suspensos, unidade: 'qtd' },
      { indicador: 'Contratos cancelados', valor: m.contratos.cancelados, unidade: 'qtd' },
    ] : []),
  ]
  const nfsMes = nfs.filter((n) => n.data_emissao.slice(0, 7) === ini.slice(0, 7))
  const motivos = rev.find((x) => x.competencia.slice(0, 7) === ini.slice(0, 7))?.motivos ?? []
  await exportarXlsxAbas(`profin-fechamento-${ini.slice(0, 7)}`, [
    aba('Resumo', resumo, [
      { titulo: 'Indicador', valor: (r) => r.indicador, largura: 42 }, { titulo: 'Valor', valor: (r) => r.valor, largura: 22 }, { titulo: 'Unidade', valor: (r) => r.unidade },
    ]),
    aba('Base de inadimplência', base, COLUNAS_BASE),
    aba('Segmentação', [...seg.quarters.map((q) => ({ ...q })), { quarter: 'Total', ...seg.total }], [
      { titulo: 'Quarter', valor: (r) => r.quarter }, { titulo: 'Bronze', valor: (r) => r.bronze }, { titulo: 'Silver', valor: (r) => r.silver },
      { titulo: 'Gold', valor: (r) => r.gold }, { titulo: 'Diamond', valor: (r) => r.diamond }, { titulo: 'Total', valor: (r) => r.total },
    ]),
    aba('Motivos do atraso', motivos, [
      { titulo: 'Motivo', valor: (r) => r.motivo, largura: 44 }, { titulo: 'Títulos vencidos', valor: (r) => r.qtd }, { titulo: '% dos vencidos', valor: (r) => r.pct },
    ]),
    aba('Cancelamentos de NF', nfsMes, [
      { titulo: 'Emissão', valor: (r) => r.data_emissao }, { titulo: 'NF', valor: (r) => r.numero_nf }, { titulo: 'Contrato', valor: (r) => r.numero_contrato },
      { titulo: 'CNPJ', valor: (r) => r.cnpj }, { titulo: 'Cliente', valor: (r) => r.cliente, largura: 40 }, { titulo: 'Valor', valor: (r) => r.valor_total },
      { titulo: 'Justificativa', valor: (r) => r.justificativa, largura: 50 },
    ]),
  ])
}

export function BotaoExportarFechamento({ competencia, compacto = false }: { competencia: string; compacto?: boolean }) {
  const toast = useToast()
  const [baixando, setBaixando] = useState(false)
  const baixar = async () => {
    setBaixando(true)
    try { await exportarFechamentoMes(competencia) } catch (e) { toast(e instanceof Error ? e.message : 'Falha ao exportar o fechamento', 'error') } finally { setBaixando(false) }
  }
  return compacto
    ? <Button size="sm" variant="ghost" loading={baixando} onClick={() => void baixar()} title={`Exportar o fechamento de ${competenciaLabel(competencia)}`} aria-label={`Exportar o fechamento de ${competenciaLabel(competencia)}`}><Download className="size-3.5" aria-hidden /></Button>
    : <Button loading={baixando} onClick={() => void baixar()}><Download className="size-4" aria-hidden />Exportar fechamento de {competenciaLabel(competencia)}</Button>
}

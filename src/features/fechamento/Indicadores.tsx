import { CartesianGrid, LabelList, Legend, Line, LineChart, ResponsiveContainer, XAxis, YAxis } from 'recharts'
import { useFechamentoMatriz, type FechamentoMatrizMes, type FonteFechamento } from '@/data/fechamento'
import { Card, CardHeader, ErrorState, Spinner } from '@/components/ui'
import { cn, int, todayISO } from '@/lib/format'

// Matriz no formato da planilha “Fechamento Mensal”: uma coluna por mês, três blocos (indicadores, segmentação de recebimento e
// índices/renovação) e o gráfico do saldo de inadimplência acumulada. Todos os números vêm do banco (fn_fechamento_matriz).

const MES = ['jan.', 'fev.', 'mar.', 'abr.', 'mai.', 'jun.', 'jul.', 'ago.', 'set.', 'out.', 'nov.', 'dez.']
const rotulo = (iso: string) => `${MES[Number(iso.slice(5, 7)) - 1]}/${iso.slice(2, 4)}`

/** 1,2MI · 214K — como na planilha. */
function compacto(v: number | null | undefined): string {
  if (v == null) return ''
  const a = Math.abs(v)
  if (a >= 1_000_000) return `${(v / 1_000_000).toFixed(1).replace('.', ',')}MI`
  return `${Math.round(v / 1000)}K`
}
const pc = (d: number) => (v: number | null | undefined) => (v == null ? '' : `${(v * 100).toFixed(d).replace('.', ',')}%`)

const FONTE_DICA: Record<FonteFechamento, string> = {
  fechado: 'Mês fechado: números congelados.',
  fechado_sem_detalhe: 'Mês fechado antes deste conjunto de indicadores: recalculado agora.',
  parcial: 'Mês em andamento: muda até o fechamento.',
  reconstruido: 'Calculado agora pelos títulos importados: recebimentos, atraso e juros são exatos; saldos de inadimplência são uma reconstrução.',
}

type Celula = { texto: string; classe?: string }
type Linha = {
  nome: string
  valor: (m: FechamentoMatrizMes) => number | null | undefined
  fmt: (v: number | null | undefined) => string
  /** Linha com semáforo frente à meta (verde, amarelo ou vermelho), calculado no banco. */
  semaforo?: 'pct_anual' | 'pct_inadimplencia_mes' | 'taxa_inadimplencia' | 'taxa_inadimplencia_sem_rj'
  cinza?: boolean
  vazio?: 'azul' | 'preto'
  estilo?: (v: number) => string | undefined
}

const L = (nome: string, valor: Linha['valor'], fmt: Linha['fmt'], extra: Partial<Linha> = {}): Linha => ({ nome, valor, fmt, ...extra })
const MOEDA = compacto
const INTEIRO = (v: number | null | undefined) => (v == null ? '' : int(v))

const BLOCO1: Linha[] = [
  L('Previsão de Recebimento', (m) => m.previsao_recebimento, MOEDA),
  L('Recebidos Total', (m) => m.recebidos_total, MOEDA),
  L('Recebidos Acumulado', (m) => m.previsao_12m, MOEDA),
  L('% Recebimento', (m) => m.pct_recebimento, pc(0)),
  L('Recebimento em Atraso', (m) => m.recebimento_atraso, MOEDA),
  L('% Recebimento em Atraso', (m) => m.pct_recebimento_atraso, pc(0)),
  L('Saldo de Baixa por Perdas', (m) => m.perdas, MOEDA, { estilo: (v) => (v >= 5000 ? 'font-bold text-red-600' : undefined) }),
  L('Saldo Inadimplência Acumulada', (m) => m.saldo_inadimplencia_acumulado, MOEDA, { cinza: true }),
  L('Saldo Inadimplência Mensal', (m) => m.saldo_inadimplencia_mes, MOEDA, { cinza: true }),
  L('Inadimplência 30 - 180 dias', (m) => m.saldo_30_180, MOEDA, { cinza: true }),
  L('Ticket Médio de Inadimplência', (m) => m.ticket_medio, MOEDA),
  L('% Anual', (m) => m.pct_anual, pc(2), { semaforo: 'pct_anual' }),
  L('% Mensal', (m) => m.pct_inadimplencia_mes, pc(2), { semaforo: 'pct_inadimplencia_mes' }),
  L('% Taxa de Inadimplência', (m) => m.taxa_inadimplencia, pc(2), { semaforo: 'taxa_inadimplencia' }),
  L('% Taxa de Inadimplência - SEM RJ', (m) => m.taxa_inadimplencia_sem_rj, pc(2), { semaforo: 'taxa_inadimplencia_sem_rj' }),
  L('Recuperação Judicial Total', (m) => m.recuperacao_judicial_total, MOEDA, { cinza: true }),
  L('Recuperação de inadimplência', (m) => m.recuperacao_inadimplencia, MOEDA),
  L('Renegociação', (m) => m.renegociacao, MOEDA, { cinza: true }),
  L('Desconto concedido', (m) => m.desconto_concedido, MOEDA, { cinza: true }),
  L('Juros e Multa Recebidos', (m) => m.juros_multa_recebidos, MOEDA),
  L('NFs canceladas por mês', (m) => m.nfs_canceladas, INTEIRO, { estilo: () => 'font-bold' }),
  L('Saldo de Contratos - Ativos', (m) => m.contratos?.ativos, INTEIRO, { cinza: true }),
  L('Saldo de Contratos - Suspensos', (m) => m.contratos?.suspensos, INTEIRO, { cinza: true }),
  L('Saldo de Contratos - Cancelados', (m) => m.contratos?.cancelados, INTEIRO, { cinza: true }),
]

const FAIXAS = ['De 1 a 5 dias', 'De 6 a 10 dias', 'De 11 a 15 dias', 'De 16 a 30 dias', 'De 31 a 60 dias', 'De 61 a 90 dias', 'Acima de 91 dias']
const BLOCO2: Linha[] = [
  ...FAIXAS.map((f, i) => L(f, (m) => m.atraso_faixas?.[i]?.valor, MOEDA, { cinza: true })),
  L('Total', (m) => m.recebimento_atraso, MOEDA, { estilo: () => 'font-bold' }),
  L('', (m) => m.pct_acima_30, pc(2), { estilo: () => 'font-bold' }),
]

const media = (m: FechamentoMatrizMes) => {
  const v = Object.values(m.indices).filter((x): x is number => typeof x === 'number')
  return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null
}
const BLOCO3: Linha[] = [
  L('IGP-M', (m) => m.indices['IGP-M'], pc(2), { cinza: true, vazio: 'preto' }),
  L('IPCA', (m) => m.indices.IPCA, pc(2), { cinza: true, vazio: 'preto' }),
  L('INPC', (m) => m.indices.INPC, pc(2), { cinza: true, vazio: 'preto' }),
  L('IPC', (m) => m.indices.IPC, pc(2), { cinza: true, vazio: 'preto' }),
  L('MÉDIA DE ÍNDICE', media, pc(2), { cinza: true, vazio: 'preto', estilo: () => 'font-bold' }),
  L('Total de contratos elegíveis', (m) => m.renovacao?.elegiveis, INTEIRO, { cinza: true, vazio: 'preto' }),
  L('Total renovados', (m) => m.renovacao?.renovados, INTEIRO, { cinza: true, vazio: 'preto' }),
  L('Taxa de renovação', (m) => m.renovacao?.taxa, pc(0), { vazio: 'preto', estilo: (v) => (v >= 0.999 ? 'bg-lime-400 font-bold' : undefined) }),
  L('Valor original', (m) => m.renovacao?.valor_original, MOEDA, { vazio: 'preto' }),
  L('Valor novo', (m) => m.renovacao?.valor_novo, MOEDA, { vazio: 'preto' }),
  L('Reajuste Realizado', (m) => m.renovacao?.reajuste, MOEDA, { vazio: 'preto' }),
  L('Meta', (m) => m.renovacao?.meta, MOEDA, { vazio: 'preto' }),
  L('Linha de Meta', (m) => m.renovacao?.linha_meta, pc(2), { vazio: 'preto' }),
  L('Suspensos/cancelados que venceriam', (m) => m.perda_ganho?.qtd, INTEIRO, { cinza: true, vazio: 'preto' }),
  L('Perda de ganho (reajuste não realizado)', (m) => m.perda_ganho?.ganho, MOEDA, { vazio: 'preto', estilo: (v) => (v > 0 ? 'font-bold text-red-600' : undefined) }),
]

/** Todas as linhas da matriz, com a unidade de cada uma (para a exportação do fechamento do mês). */
export const LINHAS_RESUMO: Array<{ nome: string; valor: Linha['valor']; unidade: 'R$' | '%' | 'qtd' }> = [...BLOCO1, ...BLOCO2, ...BLOCO3].map((l) => ({
  nome: l.nome, valor: l.valor, unidade: l.fmt === MOEDA ? 'R$' : l.fmt(0.5).includes('%') ? '%' : 'qtd',
}))

function celulas(linha: Linha, meses: FechamentoMatrizMes[]): Celula[] {
  const valores = meses.map((m) => linha.valor(m))
  return valores.map((v, i) => {
    if (v == null) return { texto: '', classe: linha.vazio === 'preto' ? 'bg-black' : 'bg-brand-800' }
    let classe = linha.cinza ? 'bg-ink-200/80' : 'bg-white'
    const cor = linha.semaforo ? meses[i].semaforo?.[linha.semaforo] : null
    if (cor === 'vermelho') classe = 'bg-red-600 font-bold text-white'
    else if (cor === 'amarelo') classe = 'bg-yellow-300 font-bold text-ink-900'
    else if (cor === 'verde') classe = 'bg-lime-500 font-bold'
    const extra = linha.estilo?.(v)
    return { texto: linha.fmt(v), classe: cn(classe, extra) }
  })
}

function Cabecalho({ titulo, meses, atual }: { titulo: string; meses: FechamentoMatrizMes[]; atual: string }) {
  return (
    <tr>
      <th className="sticky left-0 z-10 bg-brand-800 px-2 py-1 text-left font-semibold text-white">{titulo}</th>
      {meses.map((m) => (
        <th key={m.competencia} className="whitespace-nowrap border-l border-white/30 bg-brand-800 px-2 py-1 text-center font-semibold text-white" title={FONTE_DICA[m.fonte]}>
          {rotulo(m.competencia)}{m.competencia === atual ? ' *' : ''}
        </th>
      ))}
    </tr>
  )
}

function Bloco({ linhas, meses }: { linhas: Linha[]; meses: FechamentoMatrizMes[] }) {
  return (
    <>
      {linhas.map((l, i) => (
        <tr key={`${l.nome}-${i}`}>
          <th className="sticky left-0 z-10 whitespace-nowrap border-t border-white/30 bg-brand-800 px-2 py-1 text-left font-semibold text-white">{l.nome}</th>
          {celulas(l, meses).map((c, k) => (
            <td key={k} className={cn('tabular whitespace-nowrap border-l border-t border-white px-2 py-1 text-center', c.classe)}>{c.texto}</td>
          ))}
        </tr>
      ))}
    </>
  )
}

/** Indicadores do fechamento no formato da planilha: todos gerados pelo sistema. */
export function IndicadoresFechamento() {
  const ate = todayISO()
  const { data, isLoading, error, refetch } = useFechamentoMatriz(ate, 20)
  if (isLoading) return <Spinner />
  if (error || !data) return <ErrorState error={error} retry={() => void refetch()} />

  const atual = `${ate.slice(0, 7)}-01`
  const metas = data[data.length - 1]?.metas
  // o mês em andamento fica de fora: seus saldos ainda são parciais
  const grafico = data.filter((m) => m.fonte !== 'parcial').map((m) => ({ mes: rotulo(m.competencia), acumulada: m.saldo_inadimplencia_acumulado, mensal: m.saldo_inadimplencia_mes, a30: m.saldo_30_180 }))

  return (
    <Card>
      <CardHeader title="Fechamento mensal" subtitle="Mesmos indicadores da planilha, gerados pelo sistema. Passe o mouse no mês para ver se ele está fechado ou calculado agora." />
      <div className="overflow-x-auto px-3 pb-3">
        <table className="w-full border-collapse text-[11.5px]">
          <thead><Cabecalho titulo="" meses={data} atual={atual} /></thead>
          <tbody>
            <Bloco linhas={BLOCO1} meses={data} />
          </tbody>
          <thead><Cabecalho titulo="Segmentação de Recebimento" meses={data} atual={atual} /></thead>
          <tbody><Bloco linhas={BLOCO2} meses={data} /></tbody>
          <thead><Cabecalho titulo="INDICE DE CORREÇÃO DE VALOR BCB" meses={data} atual={atual} /></thead>
          <tbody><Bloco linhas={BLOCO3} meses={data} /></tbody>
        </table>
        {metas && (
          <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-ink-600" aria-label="Legenda das cores">
            <span className="font-medium">Cores frente à meta:</span>
            <span className="inline-flex items-center gap-1.5"><span className="size-3 rounded-sm bg-lime-500" aria-hidden />abaixo de {Math.round((1 - metas.margem) * 100)}% da meta</span>
            <span className="inline-flex items-center gap-1.5"><span className="size-3 rounded-sm bg-yellow-300" aria-hidden />muito perto da meta ({Math.round((1 - metas.margem) * 100)}% a 100%)</span>
            <span className="inline-flex items-center gap-1.5"><span className="size-3 rounded-sm bg-red-600" aria-hidden />acima da meta</span>
            <span className="text-ink-500">Metas: % Anual {pc(metas.anual * 100 % 1 === 0 ? 0 : 1)(metas.anual)} · % Mensal {pc(1)(metas.mensal)} · % Taxa (com e sem RJ) {pc(0)(metas.taxa)} (Configurações → Metas). Mês em andamento: percentuais só depois do fechamento.</span>
          </p>
        )}
        <p className="mt-2 text-[12px] text-ink-500">* mês em andamento. Meses sem ✓ de fechamento são recalculados agora pelos títulos importados: recebimentos, atraso por faixa e juros e multa são exatos; os saldos de inadimplência dos meses passados são uma reconstrução. Células escuras = sem dado no mês.</p>
      </div>
      <div className="border-t border-ink-100 px-3 pb-3 pt-4">
        <div className="mb-1 px-2 text-[13px] font-semibold text-ink-700">Inadimplência: acumulada, do mês e de 30 a 180 dias</div>
        <div className="h-96">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={grafico} margin={{ top: 28, right: 24, left: 8, bottom: 4 }}>
              <CartesianGrid vertical={false} stroke="#E9EAEE" />
              <XAxis dataKey="mes" tickLine={false} axisLine={false} fontSize={11} />
              <YAxis tickFormatter={(v) => compacto(v as number)} tickLine={false} axisLine={false} fontSize={11} width={52} domain={[0, 'auto']} />
              <Legend verticalAlign="bottom" iconType="circle" wrapperStyle={{ fontSize: 12, paddingTop: 8 }} />
              <Line type="monotone" name="Mensal" dataKey="mensal" stroke="#3E8CC8" strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false}>
                <LabelList dataKey="mensal" position="bottom" formatter={(v: unknown) => compacto(Number(v))} fontSize={10.5} fill="#3E8CC8" />
              </Line>
              <Line type="monotone" name="Acumulada" dataKey="acumulada" stroke="#F5A623" strokeWidth={2.5} dot={{ r: 3 }} isAnimationActive={false}>
                <LabelList dataKey="acumulada" position="top" formatter={(v: unknown) => compacto(Number(v))} fontSize={10.5} fill="#E08A00" />
              </Line>
              <Line type="monotone" name="Inadimplência 30 - 180 dias" dataKey="a30" stroke="#1D1DFF" strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false}>
                <LabelList dataKey="a30" position="top" formatter={(v: unknown) => compacto(Number(v))} fontSize={10.5} fill="#1D1DFF" />
              </Line>
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>
    </Card>
  )
}

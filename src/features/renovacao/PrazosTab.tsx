import { useMemo, useState } from 'react'
import { AlertTriangle, Download, FileSignature } from 'lucide-react'
import { useReajustesManuais } from '@/data/contratoExtras'
import { ETAPA_ADITIVO, useAlertasPrazo, type AlertaPrazo, type NivelPrazo } from '@/data/renovacaoMetricas'
import { Badge, Button, Card, Empty, ErrorState, Spinner, Stat, td, th, type Tone } from '@/components/ui'
import { CarteiraBadge } from '@/components/badges'
import { useClienteDrawer } from '@/features/cliente/ClienteDrawer'
import type { Carteira } from '@/data/types'
import { brl, cn, dateBR, int } from '@/lib/format'
import { exportarXlsx } from '@/lib/exportXlsx'
import { useRenovacaoDrawer } from './shared'

const NIVEL: Record<NivelPrazo, { rotulo: string; tom: Tone; linha: string }> = {
  vencido: { rotulo: 'Prazo vencido', tom: 'danger', linha: 'bg-danger-50/60' },
  critico: { rotulo: 'Crítico (até 7 dias)', tom: 'warn', linha: 'bg-orange-100/70' },
  atencao: { rotulo: 'Atenção (até 15 dias)', tom: 'warn', linha: 'bg-orange-50' },
  no_prazo: { rotulo: 'No prazo', tom: 'neutral', linha: '' },
}
const STATUS = { nao_aberta: 'Renovação não aberta', nao_iniciado: 'Não iniciada', em_andamento: 'Em andamento' } as const

/** Reajuste com valor combinado fora do índice: o contrato (cláusula 3.4, b) exige avisar o cliente com pelo menos 30 dias de antecedência. */
function ReajusteManualAviso() {
  const q = useReajustesManuais()
  const { open: abrirRenovacao } = useRenovacaoDrawer()
  const lista = (q.data ?? []).filter((r) => r.situacao !== 'avisado')
  if (!lista.length) return null
  return (
    <div className="space-y-2 rounded-xl border border-orange-200 bg-orange-50/60 p-4 text-[13px]">
      <p className="font-semibold">Reajuste fora do índice: avisar o cliente com 30 dias de antecedência (contrato, cláusula 3.4)</p>
      <ul className="space-y-1">
        {lista.map((r) => (
          <li key={`${r.numero_contrato}-${r.competencia}`} className="flex flex-wrap items-center gap-2">
            <Badge tone={r.situacao === 'prazo_vencido' ? 'danger' : 'warn'}>{r.situacao === 'prazo_vencido' ? 'Prazo do aviso vencido' : `Avisar até ${dateBR(r.avisar_ate)}`}</Badge>
            <button type="button" className="font-medium text-brand-700 hover:underline" onClick={() => abrirRenovacao(r.numero_contrato, r.competencia)}>{r.numero_contrato}</button>
            <span>{r.cliente ?? ''}</span>
            <span className="tabular text-ink-600">{brl(r.valor_antigo)} → {brl(r.valor_novo_manual)} ({r.reajuste >= 0 ? '+' : ''}{brl(r.reajuste)}) · vigência até {dateBR(r.vigencia)}</span>
          </li>
        ))}
      </ul>
      <p className="text-[12px] text-ink-500">Marque a comunicação do CX na renovação do contrato quando o cliente for avisado. Reajuste duplo (índice e valor combinado ao mesmo tempo) é vedado: o valor combinado substitui o índice.</p>
    </div>
  )
}

/** Prazo de cada renovação: até o último dia do mês da vigência. Contratos do modelo Aditivo vêm em destaque. */
export function PrazosTab() {
  const { data, isLoading, error, refetch } = useAlertasPrazo()
  const { open: abrirRenovacao } = useRenovacaoDrawer()
  const { open: abrirCliente } = useClienteDrawer()
  const [nivel, setNivel] = useState<NivelPrazo | 'todos'>('todos')
  const [soAditivo, setSoAditivo] = useState(false)

  const todos = data ?? []
  const base = useMemo(() => (soAditivo ? todos.filter((a) => a.precisa_aditivo) : todos), [todos, soAditivo])
  const cont = useMemo(() => {
    const c = { vencido: 0, critico: 0, atencao: 0, no_prazo: 0 }
    for (const a of base) c[a.nivel]++
    return c
  }, [base])
  const linhas = useMemo(() => {
    const ordem: Record<NivelPrazo, number> = { vencido: 0, critico: 1, atencao: 2, no_prazo: 3 }
    return base.filter((a) => nivel === 'todos' || a.nivel === nivel)
      .sort((a, b) => ordem[a.nivel] - ordem[b.nivel] || Number(b.precisa_aditivo) - Number(a.precisa_aditivo) || a.dias_restantes - b.dias_restantes)
  }, [base, nivel])

  if (isLoading) return <Spinner />
  if (error) return <ErrorState error={error} retry={() => void refetch()} />

  const aditivoPendente = todos.filter((a) => a.precisa_aditivo && a.aditivo_pendente.length > 0 && a.nivel !== 'no_prazo').length
  const Chip = ({ v, label, n }: { v: NivelPrazo | 'todos'; label: string; n: number }) => (
    <button onClick={() => setNivel(v)} aria-pressed={nivel === v}
      className={cn('rounded-lg border px-3 py-1.5 text-[13px] font-medium', nivel === v ? 'border-brand-600 bg-brand-100 text-brand-700' : 'border-ink-200 text-ink-600 hover:bg-ink-100')}>
      {label} <span className="tabular ml-1 text-ink-500">{n}</span>
    </button>
  )

  return (
    <div className="space-y-4">
      <p className="rounded-lg bg-brand-50 px-4 py-2.5 text-[13px] text-ink-700">
        Cada renovação precisa estar <b>concluída até o último dia do mês da vigência</b>. Quando o prazo se aproxima (parâmetros em Configurações → Renovação) ou passa, o contrato entra aqui para ser cobrado.
        Os contratos do modelo <b>Aditivo</b> mostram o que falta do aditivo (montar e enviar para assinatura).
        Vale <b>só o prazo inicial</b>: enquanto a renovação de um contrato não for concluída, as vigências seguintes são <b>prorrogação</b> e não geram nova linha; sem assinatura e mantendo os serviços, o contrato se renova automaticamente.
        Não entram: contrato ainda dentro do prazo inicial e renovação de mês anterior que o Omie já prorrogou.
      </p>

      <ReajusteManualAviso />

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Prazo vencido" value={int(todos.filter((a) => a.nivel === 'vencido').length)} tone={todos.some((a) => a.nivel === 'vencido') ? 'danger' : undefined} sub="renovação não concluída no mês" />
        <Stat label="Críticos" value={int(todos.filter((a) => a.nivel === 'critico').length)} tone={todos.some((a) => a.nivel === 'critico') ? 'warn' : undefined} sub="faltam até 7 dias para o fim do mês" />
        <Stat label="Aditivo pendente" value={int(aditivoPendente)} tone={aditivoPendente ? 'warn' : undefined} sub="com prazo crítico ou vencido" onClick={() => setSoAditivo((v) => !v)} active={soAditivo} />
        <Stat label="Em acompanhamento" value={int(todos.length)} sub="renovações em aberto" />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Chip v="todos" label="Todos" n={base.length} />
        <Chip v="vencido" label="Prazo vencido" n={cont.vencido} />
        <Chip v="critico" label="Críticos" n={cont.critico} />
        <Chip v="atencao" label="Atenção" n={cont.atencao} />
        <Chip v="no_prazo" label="No prazo" n={cont.no_prazo} />
        <label className="ml-2 flex items-center gap-1.5 text-[13px] text-ink-700"><input type="checkbox" className="size-4 accent-brand-600" checked={soAditivo} onChange={(e) => setSoAditivo(e.target.checked)} />Só clientes que precisam de aditivo</label>
        <Button className="ml-auto" disabled={!linhas.length} onClick={() => void exportarXlsx('profin-prazos-renovacao', linhas, COLUNAS, 'Prazos')}><Download className="size-4" aria-hidden />Exportar</Button>
      </div>

      <Card className="overflow-hidden">
        {!linhas.length
          ? <Empty title="Nenhuma renovação neste filtro">Quando uma renovação em aberto se aproximar do fim do mês da vigência, ela aparece aqui.</Empty>
          : (
            <div className="overflow-x-auto">
              <table className="w-full text-[13px]">
                <thead><tr className="border-b border-ink-100 bg-brand-25">
                  <th className={th}>Cliente</th><th className={th}>Contrato</th><th className={th}>Modelo</th><th className={th}>Fim de prazo</th><th className={th}>Prazo</th><th className={cn(th, 'text-right')}>Faltam</th>
                  <th className={th}>Situação</th><th className={th}>Aditivo / próxima etapa</th><th className={th}>Próx. reajuste</th><th className={cn(th, 'text-right')}>Valor mensal</th>
                </tr></thead>
                <tbody>
                  {linhas.map((a) => (
                    <tr key={`${a.numero_contrato}-${a.competencia}`} onClick={() => (a.status === 'nao_aberta' ? abrirCliente(a.cnpj) : abrirRenovacao(a.numero_contrato, a.competencia))}
                      className={cn('cursor-pointer border-b border-ink-100 last:border-0 hover:brightness-95', NIVEL[a.nivel].linha, a.precisa_aditivo && 'shadow-[inset_4px_0_0_0_var(--color-brand-600)]')}>
                      <td className={td}><span className="font-medium">{a.cliente}</span> {a.carteira && <CarteiraBadge carteira={a.carteira as Carteira} />}</td>
                      <td className={cn(td, 'tabular')}>{a.numero_contrato}</td>
                      <td className={td}>{a.precisa_aditivo ? <Badge tone="brand"><FileSignature className="size-3" aria-hidden />Aditivo</Badge> : <span className="text-ink-500">{a.modelo_renovacao ?? '—'}</span>}</td>
                      <td className={cn(td, 'tabular')}>{dateBR(a.vigencia_final)}{a.em_aviso && a.nivel !== 'vencido' && <span className="block text-[11.5px] font-normal text-ink-500" title="Já passou da data de aviso (fim de prazo menos os dias de aviso do contrato)">avisar desde {dateBR(a.avisar_ate)}</span>}{a.prorrogada_ate && <span className="block text-[11.5px] font-normal text-ink-500" title="O Omie já prorrogou a vigência: sem assinatura e mantendo os serviços, o contrato se renova automaticamente">prorrogado até {dateBR(a.prorrogada_ate)}</span>}</td>
                      <td className={cn(td, 'tabular')}>{dateBR(a.prazo)}</td>
                      <td className={cn(td, 'tabular text-right')}><Badge tone={NIVEL[a.nivel].tom}>{a.dias_restantes < 0 ? `${-a.dias_restantes}d de atraso` : a.dias_restantes === 0 ? 'hoje' : `${a.dias_restantes}d`}</Badge></td>
                      <td className={td}>{STATUS[a.status]}{a.total_obrigatorias ? <span className="tabular ml-1 text-[12px] text-ink-500">{a.total_feitas}/{a.total_obrigatorias}</span> : null}</td>
                      <td className={td}>
                        {a.precisa_aditivo && a.aditivo_pendente.length > 0
                          ? <span className="inline-flex items-center gap-1 font-medium text-orange-700"><AlertTriangle className="size-3.5" aria-hidden />{a.aditivo_pendente.map((e) => ETAPA_ADITIVO[e] ?? e).join(' · ')}</span>
                          : a.etapa_atual ?? <span className="text-ink-400">—</span>}
                      </td>
                      <td className={cn(td, 'tabular')}>{a.proximo_reajuste ? dateBR(a.proximo_reajuste) : <span className="text-ink-400">—</span>}</td>
                      <td className={cn(td, 'tabular text-right')}>{brl(a.valor_antigo)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
      </Card>
    </div>
  )
}

const COLUNAS = [
  { titulo: 'Cliente', valor: (a: AlertaPrazo) => a.cliente, largura: 36 }, { titulo: 'Contrato', valor: (a: AlertaPrazo) => a.numero_contrato },
  { titulo: 'Modelo', valor: (a: AlertaPrazo) => a.modelo_renovacao }, { titulo: 'Fim de prazo', valor: (a: AlertaPrazo) => a.vigencia_final }, { titulo: 'Prorrogado no Omie até', valor: (a: AlertaPrazo) => a.prorrogada_ate },
  { titulo: 'Prazo (fim do mês)', valor: (a: AlertaPrazo) => a.prazo }, { titulo: 'Dias restantes', valor: (a: AlertaPrazo) => a.dias_restantes },
  { titulo: 'Nível', valor: (a: AlertaPrazo) => NIVEL[a.nivel].rotulo }, { titulo: 'Situação', valor: (a: AlertaPrazo) => STATUS[a.status] },
  { titulo: 'Etapa atual', valor: (a: AlertaPrazo) => a.etapa_atual },
  { titulo: 'Aditivo pendente', valor: (a: AlertaPrazo) => a.aditivo_pendente.map((e) => ETAPA_ADITIVO[e] ?? e).join(' · ') },
  { titulo: 'Avisar desde', valor: (a: AlertaPrazo) => a.avisar_ate }, { titulo: 'Próximo reajuste', valor: (a: AlertaPrazo) => a.proximo_reajuste },
  { titulo: 'Valor mensal', valor: (a: AlertaPrazo) => a.valor_antigo },
]

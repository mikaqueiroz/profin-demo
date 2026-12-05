import { useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Gavel, Landmark, Search, Send } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { lancarPerdasPdd, usePddAEncaminhar, type PddAEncaminhar } from '@/data/perdas'
import { Badge, Button, Card, CardHeader, Empty, ErrorState, Input, Modal, Select, Spinner, td, th } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { useClienteDrawer } from '@/features/cliente/ClienteDrawer'
import { useCompetenciaMinima } from '@/features/perdas/Lancamentos'
import { brl, cn, dateBR, int, monthShort, todayISO } from '@/lib/format'
import { rotuloNota } from '@/lib/notaFiscal'

const FAIXAS = [{ v: '', t: 'Todos os prazos' }, { v: '200', t: '200+ dias' }, { v: '250', t: '250+ dias' }, { v: '300', t: '300+ dias (viabilidade judicial)' }]

/** Competências entre o mês seguinte ao saldo de partida da PDD e o mês atual, do mais recente para o mais antigo. */
function useCompetencias() {
  const minimo = useCompetenciaMinima()
  const atual = todayISO().slice(0, 7)
  return useMemo(() => {
    const out: string[] = []
    let [a, m] = atual.split('-').map(Number)
    while (`${a}-${String(m).padStart(2, '0')}` >= minimo && out.length < 36) {
      out.push(`${a}-${String(m).padStart(2, '0')}`)
      m -= 1
      if (m === 0) { m = 12; a -= 1 }
    }
    return out
  }, [minimo, atual])
}

/** Fluxo de encaminhamento em massa: toda perda lançada esteve antes na PDD. */
export function EncaminharPerdas() {
  const { data, isLoading, error, refetch } = usePddAEncaminhar()
  const { can } = useAuth()
  const { open } = useClienteDrawer()
  const qc = useQueryClient()
  const toast = useToast()
  const competencias = useCompetencias()

  const [busca, setBusca] = useState('')
  const [faixa, setFaixa] = useState('')
  const [excluirRj, setExcluirRj] = useState(false)
  const [sel, setSel] = useState<string[]>([])
  const [mes, setMes] = useState(todayISO().slice(0, 7))
  const [confirmando, setConfirmando] = useState(false)

  const linhas = useMemo(() => {
    const q = busca.trim().toLowerCase()
    return (data ?? []).filter((t) => {
      if (q && !t.cliente.toLowerCase().includes(q) && !t.nota_fiscal.toLowerCase().includes(q) && !(t.numero_contrato ?? '').toLowerCase().includes(q)) return false
      if (faixa && t.dias_hoje < Number(faixa)) return false
      if (excluirRj && t.recuperacao_judicial) return false
      return true
    })
  }, [data, busca, faixa, excluirRj])

  const marcadas = useMemo(() => (data ?? []).filter((t) => sel.includes(t.nota_fiscal)), [data, sel])
  const valorSel = marcadas.reduce((s, t) => s + t.valor_a_receber, 0)
  const todosMarcados = linhas.length > 0 && linhas.every((t) => sel.includes(t.nota_fiscal))

  const mut = useMutation({
    mutationFn: () => lancarPerdasPdd(sel, `${mes}-01`),
    onSuccess: async (r) => {
      await qc.invalidateQueries()
      setSel([]); setConfirmando(false)
      toast(`${int(r.lancadas)} nota(s) lançada(s) como perda em ${monthShort(r.mes)} · ${brl(r.valor)}${r.ignoradas.length ? ` · ${r.ignoradas.length} não lançada(s): ${r.ignoradas[0].motivo}` : ''}`)
    },
    onError: (e) => { setConfirmando(false); toast(e instanceof Error ? e.message : 'Não foi possível lançar as perdas', 'error') },
  })

  if (isLoading) return <Spinner />
  if (error) return <ErrorState error={error} retry={() => void refetch()} />

  const alternar = (nota: string, v: boolean) => setSel((s) => (v ? [...s, nota] : s.filter((x) => x !== nota)))
  const total = (data ?? []).reduce((s, t) => s + t.valor_a_receber, 0)

  return (
    <div className="space-y-3">
      <p className="rounded-lg bg-brand-50 px-4 py-3 text-[13px] text-ink-600">
        Toda perda lançada esteve antes na PDD. Aqui ficam os títulos que <b>já entraram na PDD</b> e ainda <b>não foram lançados como perda</b>: marque os que serão
        reconhecidos como perda, escolha o mês da baixa e lance de uma vez. Cada nota vira um lançamento manual (dá para excluir em “Lançamentos manuais”) e abate a PDD do mês escolhido.
      </p>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-ink-400" aria-hidden />
          <Input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Cliente, NF ou contrato" className="w-56 pl-8" aria-label="Buscar" />
        </div>
        <Select value={faixa} onChange={(e) => setFaixa(e.target.value)} className="w-60" aria-label="Prazo de vencido">
          {FAIXAS.map((f) => <option key={f.v} value={f.v}>{f.t}</option>)}
        </Select>
        <label className="flex items-center gap-2 text-[13px] text-ink-600">
          <input type="checkbox" className="size-4 accent-brand-600" checked={excluirRj} onChange={(e) => setExcluirRj(e.target.checked)} />Sem recuperação judicial
        </label>
        <span className="ml-auto text-[13px] text-ink-500">{int(linhas.length)} de {int(data?.length)} títulos · {brl(total)}</span>
      </div>

      {can('importar') && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-ink-100 bg-white px-4 py-2.5">
          <span className="text-[13px]"><b>{int(marcadas.length)}</b> selecionada(s) · <b className="tabular">{brl(valorSel)}</b></span>
          <label className="ml-auto flex items-center gap-2 text-[13px] text-ink-600">Mês da baixa
            <Select value={mes} onChange={(e) => setMes(e.target.value)} className="w-36" aria-label="Mês da baixa">
              {competencias.map((c) => <option key={c} value={c}>{monthShort(`${c}-01`)}</option>)}
            </Select>
          </label>
          <Button variant="primary" disabled={marcadas.length === 0} onClick={() => setConfirmando(true)}><Send className="size-4" aria-hidden />Lançar como perda</Button>
        </div>
      )}

      <Card className="overflow-hidden">
        <CardHeader title="Títulos na PDD aguardando encaminhamento" subtitle="Ordenados pelos mais antigos. Clique no cliente para ver a cobrança antes de decidir." />
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead><tr className="border-b border-ink-100 bg-brand-25">
              {can('importar') && <th className={th}><input type="checkbox" aria-label="Selecionar todos do filtro" className="size-4 accent-brand-600" checked={todosMarcados}
                onChange={(e) => setSel((s) => (e.target.checked ? [...new Set([...s, ...linhas.map((t) => t.nota_fiscal)])] : s.filter((n) => !linhas.some((t) => t.nota_fiscal === n))))} /></th>}
              <th className={th}>Cliente</th><th className={th}>NF</th><th className={th}>Vencimento</th><th className={th}>Entrou na PDD</th>
              <th className={cn(th, 'text-right')}>Dias</th><th className={cn(th, 'text-right')}>Saldo a receber</th><th className={th} />
            </tr></thead>
            <tbody>
              {linhas.map((t) => <Linha key={t.nota_fiscal} t={t} podeSel={can('importar')} marcado={sel.includes(t.nota_fiscal)} onSel={(v) => alternar(t.nota_fiscal, v)} onOpen={() => open(t.cnpj)} />)}
            </tbody>
          </table>
        </div>
        {linhas.length === 0 && <Empty title="Nenhum título aguardando encaminhamento">Os títulos aparecem aqui quando completam os dias da PDD e ainda não foram lançados como perda.</Empty>}
      </Card>

      <Modal open={confirmando} onClose={() => setConfirmando(false)} title="Lançar como perda"
        footer={<><Button onClick={() => setConfirmando(false)}>Cancelar</Button><Button variant="primary" loading={mut.isPending} onClick={() => mut.mutate()}>Lançar {int(marcadas.length)} nota(s)</Button></>}>
        <p className="text-sm text-ink-700">
          {int(marcadas.length)} nota(s), <b>{brl(valorSel)}</b>, serão lançadas como perda em <b>{monthShort(`${mes}-01`)}</b> e abatem a PDD desse mês.
          Os lançamentos ficam em “Lançamentos manuais” e podem ser excluídos se algo for lançado por engano.
        </p>
      </Modal>
    </div>
  )
}

function Linha({ t, podeSel, marcado, onSel, onOpen }: { t: PddAEncaminhar; podeSel: boolean; marcado: boolean; onSel: (v: boolean) => void; onOpen: () => void }) {
  return (
    <tr className={cn('border-b border-ink-100 last:border-0', marcado && 'bg-brand-50')}>
      {podeSel && <td className={td}><input type="checkbox" checked={marcado} onChange={(e) => onSel(e.target.checked)} aria-label={`Selecionar ${t.nota_fiscal}`} className="size-4 accent-brand-600" /></td>}
      <td className={td}><button onClick={onOpen} className="text-left font-medium hover:text-brand-700 hover:underline">{t.cliente}</button>{t.numero_contrato && <div className="tabular text-[12px] text-ink-500">{t.numero_contrato}</div>}</td>
      <td className={cn(td, 'tabular')}>{rotuloNota(t.nota_fiscal)}</td>
      <td className={cn(td, 'tabular')}>{dateBR(t.vencimento)}</td>
      <td className={cn(td, 'tabular')}>{dateBR(t.cruza)}</td>
      <td className={cn(td, 'tabular text-right', t.dias_hoje >= 300 && 'font-medium text-danger-700')}>{int(t.dias_hoje)}d</td>
      <td className={cn(td, 'tabular text-right')}>{brl(t.valor_a_receber)}{t.situacao_pdd === 'parcial' && <div className="text-[12px] text-ink-500" title="Recebimento parcial não conta como pago">recebido parcialmente</div>}</td>
      <td className={td}>
        <div className="flex flex-wrap gap-1">
          {t.recuperacao_judicial && <Badge tone="dark" title="Recuperação judicial"><Gavel className="size-3" aria-hidden />RJ</Badge>}
          {t.em_cartorio && <Badge tone="brand"><Landmark className="size-3" aria-hidden />{t.protestado ? 'Protestada' : 'Cartório'}</Badge>}
          {t.enviado_assessoria && <Badge tone="brand">Assessoria</Badge>}
        </div>
      </td>
    </tr>
  )
}

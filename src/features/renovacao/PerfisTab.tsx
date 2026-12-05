import { useMemo, useState } from 'react'
import { Download, Search } from 'lucide-react'
import { usePerfisRenovacao } from '@/data/queries'
import type { Contrato, RenovacaoPerfil } from '@/data/types'
import { Badge, Button, Card, Empty, ErrorState, Input, Select, Spinner, Stat, td, th } from '@/components/ui'
import { useClienteDrawer } from '@/features/cliente/ClienteDrawer'
import { brl, cn, dateBR, int } from '@/lib/format'
import { exportarXlsx } from '@/lib/exportXlsx'
import { PerfilInline } from './shared'

const PAGINA = 80
type Linha = Contrato & { cliente: string; perfil: RenovacaoPerfil | null }

/** Índice, tipo de pagamento e modelo de renovação salvos por contrato/cliente — preenchidos uma vez, reaproveitados todo ciclo. */
export function PerfisTab() {
  const { data, isLoading, error, refetch } = usePerfisRenovacao()
  const { open } = useClienteDrawer()
  const [busca, setBusca] = useState('')
  const [filtro, setFiltro] = useState<'' | 'incompletos' | 'aditivo' | 'proximos'>('incompletos')
  const [indice, setIndice] = useState('')
  const [limite, setLimite] = useState(PAGINA)

  const stats = useMemo(() => {
    const d = data ?? []
    const incompleto = (l: Linha) => !l.perfil?.indice || !l.perfil?.tipo_pagamento || !l.perfil?.modelo_renovacao
    return { total: d.length, incompletos: d.filter(incompleto).length, aditivo: d.filter((l) => l.perfil?.modelo_renovacao === 'Aditivo').length, incompleto }
  }, [data])

  const linhas = useMemo(() => {
    const q = busca.trim().toLowerCase()
    return (data ?? []).filter((l) => {
      if (q && !l.cliente.toLowerCase().includes(q) && !l.numero.toLowerCase().includes(q)) return false
      if (filtro === 'incompletos' && !stats.incompleto(l)) return false
      if (filtro === 'aditivo' && l.perfil?.modelo_renovacao !== 'Aditivo') return false
      if (filtro === 'proximos' && !(l.vigencia_final && l.vigencia_final <= new Date(Date.now() + 90 * 864e5).toISOString().slice(0, 10))) return false
      if (indice === 'vazio' ? !!l.perfil?.indice : indice && l.perfil?.indice !== indice) return false
      return true
    })
  }, [data, busca, filtro, indice, stats])

  if (isLoading) return <Spinner />
  if (error) return <ErrorState error={error} retry={() => void refetch()} />

  return (
    <div>
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Contratos ativos" value={int(stats.total)} />
        <Stat label="Perfil incompleto" value={int(stats.incompletos)} sub="falta índice, pagamento ou modelo" tone={stats.incompletos ? 'warn' : 'ok'} onClick={() => setFiltro(filtro === 'incompletos' ? '' : 'incompletos')} active={filtro === 'incompletos'} />
        <Stat label="Modelo Aditivo" value={int(stats.aditivo)} sub="exigem aditivo assinado" onClick={() => setFiltro(filtro === 'aditivo' ? '' : 'aditivo')} active={filtro === 'aditivo'} />
        <Stat label="Vencem em 90 dias" value={int((data ?? []).filter((l) => l.vigencia_final && l.vigencia_final <= new Date(Date.now() + 90 * 864e5).toISOString().slice(0, 10)).length)} onClick={() => setFiltro(filtro === 'proximos' ? '' : 'proximos')} active={filtro === 'proximos'} />
      </div>

      <p className="mb-3 rounded-lg bg-brand-50 px-4 py-2.5 text-[13px] text-ink-700">
        Estes dados <b>ficam salvos no contrato</b> e alimentam cada nova renovação — não é mais preciso conferir e preencher todo mês. Mudanças pontuais de um ciclo (valor negociado, outro índice) são feitas no próprio cartão do pipeline.
      </p>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-ink-400" aria-hidden />
          <Input value={busca} onChange={(e) => { setBusca(e.target.value); setLimite(PAGINA) }} placeholder="Cliente ou contrato" className="w-56 pl-8" aria-label="Buscar" />
        </div>
        <Select value={filtro} onChange={(e) => { setFiltro(e.target.value as typeof filtro); setLimite(PAGINA) }} className="w-52" aria-label="Filtro">
          <option value="">Todos os contratos</option><option value="incompletos">Perfil incompleto</option><option value="aditivo">Modelo Aditivo</option><option value="proximos">Vencem em 90 dias</option>
        </Select>
        <Select value={indice} onChange={(e) => setIndice(e.target.value)} className="w-40" aria-label="Índice"><option value="">Todo índice</option><option>IGP-M</option><option>IPCA</option><option>INPC</option><option>IPC</option><option>Sem índice</option><option value="vazio">Sem definir</option></Select>
        <Button className="ml-auto" onClick={() => void exportarXlsx('profin-perfis-renovacao', linhas, COLUNAS, 'Perfis')}><Download className="size-4" aria-hidden />Exportar</Button>
      </div>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-[13px]">
            <thead><tr className="border-b border-ink-100 bg-brand-25">
              <th className={th}>Cliente</th><th className={th}>Contrato</th><th className={th}>Vigência final</th><th className={cn(th, 'text-right')}>Valor mensal</th><th className={cn(th, 'min-w-[28rem]')}>Índice · Pagamento · Modelo</th>
            </tr></thead>
            <tbody>
              {linhas.slice(0, limite).map((l) => (
                <tr key={l.numero} className="border-b border-ink-100 last:border-0 hover:bg-brand-25">
                  <td className={td}><button onClick={() => open(l.cnpj)} className="text-left font-medium hover:text-brand-700 hover:underline">{l.cliente}</button></td>
                  <td className={cn(td, 'tabular')}>{l.numero}</td>
                  <td className={cn(td, 'tabular')}>{dateBR(l.vigencia_final)}{l.vigencia_final && l.vigencia_final < new Date().toISOString().slice(0, 10) && <Badge tone="danger" className="ml-1.5">vencida</Badge>}</td>
                  <td className={cn(td, 'tabular text-right')}>{brl(l.valor_mensal)}</td>
                  <td className={td}><PerfilInline numero={l.numero} perfil={l.perfil} compact /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {linhas.length === 0 && <Empty title="Nenhum contrato neste filtro">{filtro === 'incompletos' ? 'Todos os contratos ativos já têm índice, pagamento e modelo definidos.' : 'Ajuste os filtros.'}</Empty>}
        {linhas.length > limite && <div className="border-t border-ink-100 p-3 text-center"><Button variant="ghost" onClick={() => setLimite((l) => l + PAGINA)}>Mostrar mais ({int(linhas.length - limite)} restantes)</Button></div>}
      </Card>
    </div>
  )
}

const COLUNAS = [
  { titulo: 'Cliente', valor: (l: Linha) => l.cliente, largura: 34 },
  { titulo: 'Contrato', valor: (l: Linha) => l.numero },
  { titulo: 'Vigência final', valor: (l: Linha) => l.vigencia_final },
  { titulo: 'Valor mensal', valor: (l: Linha) => l.valor_mensal },
  { titulo: 'Índice', valor: (l: Linha) => l.perfil?.indice },
  { titulo: 'Tipo de pagamento', valor: (l: Linha) => l.perfil?.tipo_pagamento },
  { titulo: 'Modelo de renovação', valor: (l: Linha) => l.perfil?.modelo_renovacao },
]

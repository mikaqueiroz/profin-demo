import { useEffect, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Search } from 'lucide-react'
import { aplicarServicosContrato, recalcular, useFatResumo, useUsoBusca, vincularUnidades, type UsoBusca } from '@/data/faturamentoCalc'
import { escolher } from '@/components/Dialogo'
import { Badge, Button, Input, Modal, Spinner } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { invalidarContrato, invalidarFaturamento } from '@/data/invalidar'
import { int, todayISO } from '@/lib/format'

const chave = (e: number, u: number) => `${e}|${u}`
const USO: Record<string, string> = { APOIO: 'apoio', TESTES_INTERNOS: 'teste interno', POC_CLIENTE: 'POC de cliente' }

/**
 * Vincula unidades do Opslog a ESTE contrato, sem sair da ficha: marque as unidades (busca por empresa, unidade ou código) e salve.
 * A lista vem direto do consolidado importado do mês (qualquer tipo de uso), não do cadastro: se a unidade está no arquivo e foi importada, ela aparece aqui.
 * Os serviços cadastrados no contrato são criados nas unidades marcadas, a unidade que estava em outro contrato é movida (fica uma movimentação para revisar) e o mês é recalculado.
 */
export function VincularUnidadesContrato({ contrato, competencia, onClose, aoVincular }: { contrato: string; competencia: string | null; onClose: () => void; /** chamado depois de vincular (ex.: passar para o próximo cartão da fila) */ aoVincular?: () => void }) {
  const qc = useQueryClient(); const toast = useToast()
  const mes = competencia ?? `${todayISO().slice(0, 7)}-01`
  const resumo = useFatResumo(mes).data
  const [busca, setBusca] = useState('')
  const [buscaAtraso, setBuscaAtraso] = useState('')
  useEffect(() => { const t = setTimeout(() => setBuscaAtraso(busca), 250); return () => clearTimeout(t) }, [busca])
  const [sel, setSel] = useState<Map<string, UsoBusca>>(new Map())
  const [soSem, setSoSem] = useState(false)
  const un = useUsoBusca(mes, buscaAtraso, soSem)
  const lista = un.data ?? []
  const alterna = (u: UsoBusca) => setSel((x) => { const n = new Map(x); const k = chave(u.cod_empresa, u.cod_unidade); if (n.has(k)) n.delete(k); else n.set(k, u); return n })
  const salva = useMutation({
    mutationFn: async (modo: 'mover' | 'manter') => {
      const marcadas = [...sel.values()]
      const unidades = marcadas.map((u) => ({ cod_empresa: u.cod_empresa, cod_unidade: u.cod_unidade }))
      // substituir: a unidade sai dos outros contratos (e os itens dela vêm para este) antes de receber os serviços deste contrato
      const emOutro = marcadas.filter((u) => u.contratos.some((c) => c !== contrato)).map((u) => ({ cod_empresa: u.cod_empresa, cod_unidade: u.cod_unidade }))
      if (modo === 'mover' && emOutro.length) await vincularUnidades(emOutro, contrato, false, true, false)
      const r = await aplicarServicosContrato(contrato, unidades)
      if (competencia) await recalcular(competencia)
      return r
    },
    onSuccess: async (r) => {
      await invalidarContrato(qc); await invalidarFaturamento(qc)
      toast(`${int(r.unidades)} unidade(s) vinculada(s) ao contrato ${contrato}${r.criados ? `, ${int(r.criados)} item(ns) de serviço criado(s)` : ''}.${competencia ? ' Faturamento recalculado.' : ''}`)
      onClose(); aoVincular?.()
    },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível vincular', 'error'),
  })
  // a unidade que já está em outro contrato: pergunta SEMPRE se substitui (sai do outro) ou se fica nos dois
  const vincula = async () => {
    const emOutro = [...sel.values()].filter((u) => u.contratos.some((c) => c !== contrato))
    if (!emOutro.length) { salva.mutate('manter'); return }
    const nomes = emOutro.slice(0, 6).map((u) => `• ${u.unidade ?? u.cod_unidade} (#${u.cod_empresa}/${u.cod_unidade}) · hoje em ${u.contratos.filter((c) => c !== contrato).join(', ')}`).join('\n')
    const escolha = await escolher(`${emOutro.length === 1 ? 'Esta unidade já está' : `Estas ${emOutro.length} unidades já estão`} em outro contrato:\n${nomes}${emOutro.length > 6 ? `\n… e mais ${emOutro.length - 6}` : ''}\n\nO que fazer ao vincular ao contrato ${contrato}?`, {
      titulo: 'Unidade já tem contrato',
      opcoes: [
        { valor: 'mover', rotulo: 'Substituir: passar para este contrato', descricao: 'A unidade sai do outro contrato e fica só neste; os serviços dela vêm junto. O outro contrato fica com uma movimentação para revisar.', destaque: true },
        { valor: 'manter', rotulo: 'Manter nos dois contratos', descricao: 'A unidade continua no outro contrato e também entra neste, com os serviços cadastrados neste contrato.' },
      ],
    })
    if (escolha === 'mover' || escolha === 'manter') salva.mutate(escolha)
  }
  return (
    <Modal open onClose={onClose} size="lg" title={`Vincular unidades ao contrato ${contrato}`}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" loading={salva.isPending} disabled={!sel.size} motivo="Marque ao menos uma unidade" onClick={() => void vincula()}>{sel.size ? `Vincular ${int(sel.size)} unidade(s)` : 'Vincular'}</Button></>}>
      <div className="space-y-3 text-[13px]">
        <p className="text-ink-600">
          Consolidado do Opslog de {mes.slice(5, 7)}/{mes.slice(0, 4)}
          {resumo?.uso.unidades ? <> importado: <b>{int(resumo.uso.unidades)} unidades</b>{resumo.uso.arquivo ? <> · arquivo <i>{resumo.uso.arquivo}</i></> : null}.</> : <>: <b>nenhum arquivo importado neste mês</b> (importe em Cálculo de faturamento › Importar).</>}
          {' '}Os serviços do contrato são criados nas unidades marcadas e o faturamento é recalculado.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative"><Search className="pointer-events-none absolute left-2.5 top-3 size-4 text-ink-400" aria-hidden /><Input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Empresa, unidade ou código" className="w-64 pl-8" aria-label="Buscar unidade" autoFocus /></div>
          <label className="flex items-center gap-1.5 text-ink-700"><input type="checkbox" checked={soSem} onChange={(e) => setSoSem(e.target.checked)} />Só unidades sem contrato</label>
          <span className="ml-auto text-ink-500">{un.isFetching ? 'Buscando…' : `${int(lista.length)} unidade(s)${lista.length >= 300 ? ' (as 300 primeiras)' : ''}`}</span>
        </div>
        {un.isLoading ? <Spinner /> : !lista.length ? (
          <p className="rounded-lg border border-ink-100 p-3 text-ink-600">
            {buscaAtraso.trim() ? <>Nenhuma unidade com “{buscaAtraso.trim()}” no consolidado importado{resumo?.uso.arquivo ? <> (<i>{resumo.uso.arquivo}</i>)</> : null}. Se ela está num arquivo mais novo, importe o consolidado de novo em Cálculo de faturamento › Importar.</> : soSem ? 'Nenhuma unidade sem contrato. Desmarque “Só unidades sem contrato” para ver as que já estão em algum contrato.' : 'O consolidado deste mês ainda não foi importado.'}
          </p>
        ) : (
          <ul className="scroll-thin max-h-80 overflow-y-auto rounded-lg border border-ink-100">
            {lista.map((u) => {
              const jaAqui = u.contratos.includes(contrato)
              const outros = u.contratos.filter((x) => x !== contrato)
              return (
                <li key={chave(u.cod_empresa, u.cod_unidade)} className="border-b border-ink-100 last:border-0">
                  <label className={jaAqui ? 'flex items-center gap-2 px-3 py-2 opacity-70' : 'flex cursor-pointer items-center gap-2 px-3 py-2 hover:bg-ink-50'}>
                    <input type="checkbox" disabled={jaAqui} checked={jaAqui || sel.has(chave(u.cod_empresa, u.cod_unidade))} onChange={() => alterna(u)} />
                    <span className="min-w-0 flex-1 truncate"><b>{u.unidade ?? u.cod_unidade}</b> <span className="text-ink-500">· {u.empresa ?? '—'} · #{u.cod_empresa}/{u.cod_unidade} · {int(u.placas)} placas</span></span>
                    {u.usada_para && USO[u.usada_para] && <Badge tone="neutral" title="Uso da unidade no Opslog">{USO[u.usada_para]}</Badge>}
                    {jaAqui ? <Badge tone="ok">já neste contrato</Badge>
                      : outros.length > 0 ? <Badge tone="warn" title="A unidade está em outro contrato: será movida para este">hoje em {outros.join(', ')}</Badge>
                      : <Badge tone="info">sem contrato</Badge>}
                  </label>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </Modal>
  )
}

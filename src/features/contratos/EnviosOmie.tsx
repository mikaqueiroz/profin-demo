import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCheck, FolderSync, Trash2 } from 'lucide-react'
import { getContratosEnvio, getLinhasOmie } from '@/data/contratosCad'
import { confirmarExportacao, descartarExportacao, getItensExportacao, prepararContratos, prepararEmpresas, registrarBaseline, useExportacoes, type Exportacao } from '@/data/omieEnvio'
import { Badge, Button, Modal, Spinner } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { invalidarContrato } from '@/data/invalidar'
import { dateBR, int } from '@/lib/format'
import { confirmar } from '@/components/Dialogo'

const dh = (iso: string) => `${dateBR(iso.slice(0, 10))} ${new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`
const ESCOPO = { alterados: 'só novos e alterados', todos: 'todos da lista', baseline: 'já estava no Omie' } as const

/** Registro interno de tudo o que foi gerado e enviado ao Omie (contratos e empresas), com a confirmação de cada envio. */
export function EnviosOmieModal({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient(); const toast = useToast()
  const q = useExportacoes()
  const [ver, setVer] = useState<number | null>(null)
  const [prog, setProg] = useState<string | null>(null)
  const refresca = async () => { await qc.invalidateQueries({ queryKey: ['omie'] }); await invalidarContrato(qc) }
  const confirma = useMutation({ mutationFn: (id: number) => confirmarExportacao(id), onSuccess: async () => { await refresca(); toast('Envio confirmado') }, onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível confirmar', 'error') })
  const descarta = useMutation({ mutationFn: (id: number) => descartarExportacao(id), onSuccess: async () => { await refresca(); toast('Envio descartado') }, onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível descartar', 'error') })
  const itens = useQuery({ queryKey: ['omie', 'itens', ver], queryFn: () => getItensExportacao(ver as number), enabled: ver != null, staleTime: 60_000 })

  // o que já existe no Omie (contratos importados de lá e as empresas deles) conta como já enviado: o primeiro envio incremental não leva tudo de novo
  const baseline = async () => {
    if (!(await confirmar('Marcar como já enviados ao Omie todos os contratos que vieram do Omie (e as empresas deles), com o conteúdo de hoje? Depois disso, a planilha “somente alterados” leva só o que mudar a partir de agora.'))) return
    try {
      setProg('Lendo os contratos que vieram do Omie')
      const numeros = (await getContratosEnvio()).filter((c) => c.origem === 'omie').map((c) => c.numero)
      if (!numeros.length) { toast('Nenhum contrato veio do Omie.'); return }
      const dados = await getLinhasOmie(numeros)
      setProg('Calculando o conteúdo de cada contrato')
      const p = await prepararContratos(numeros, dados)
      await registrarBaseline('contratos', [...p.hashes].map(([chave, hash]) => ({ chave, hash })))
      setProg('Calculando o conteúdo de cada empresa')
      const e = await prepararEmpresas(dados)
      await registrarBaseline('empresas', [...e.hashes].map(([chave, hash]) => ({ chave, hash })))
      await refresca()
      toast(`Marcados como já enviados: ${int(p.hashes.size)} contrato(s) e ${int(e.hashes.size)} empresa(s)`)
    } catch (x) { toast(x instanceof Error ? x.message : 'Não foi possível marcar', 'error') } finally { setProg(null) }
  }
  const linha = (e: Exportacao) => (
    <tr key={e.id} className="border-t border-ink-100 align-top">
      <td className="py-1.5 pr-2 tabular">#{e.id}</td><td className="pr-2">{dh(e.gerada_em)}</td>
      <td className="pr-2">{e.tipo === 'contratos' ? 'Contratos' : 'Empresas'}<span className="block text-[11px] text-ink-500">{ESCOPO[e.escopo]}</span></td>
      <td className="tabular pr-2 text-right">{int(e.qtd)}{e.escopo !== 'baseline' && <span className="block text-[11px] text-ink-500">{int(e.novos)} novos · {int(e.alterados)} alterados</span>}</td>
      <td className="pr-2">{e.por ?? '—'}</td>
      <td className="pr-2">{e.confirmada_em ? <Badge tone="ok" title={e.confirmada_por ? `por ${e.confirmada_por}` : undefined}>enviado {dh(e.confirmada_em)}</Badge> : <Badge tone="warn">gerado, não confirmado</Badge>}</td>
      <td className="whitespace-nowrap text-right">
        <Button size="sm" variant="ghost" onClick={() => setVer(ver === e.id ? null : e.id)}>{ver === e.id ? 'Ocultar' : 'Ver itens'}</Button>
        {!e.confirmada_em && <Button size="sm" variant="ghost" loading={confirma.isPending} onClick={() => confirma.mutate(e.id)} title="Importou no Omie? Confirma o envio"><CheckCheck className="size-3.5" aria-hidden />Confirmar</Button>}
        {!e.confirmada_em && <Button size="sm" variant="ghost" loading={descarta.isPending} onClick={() => { void confirmar(`Descartar o envio #${e.id}? Nada foi marcado como enviado.`).then((ok) => { if (ok) { descarta.mutate(e.id); } })}}><Trash2 className="size-3.5" aria-hidden />Descartar</Button>}
      </td>
    </tr>
  )
  return (
    <Modal open onClose={onClose} size="xl" title="Registro de envios ao Omie">
      <div className="space-y-3 text-[13px]">
        <p className="rounded-lg border border-ink-100 bg-brand-25 p-2.5 text-ink-700">Cada planilha gerada (contratos ou empresas) fica registrada aqui. Só vale como <b>enviado</b> depois de confirmado; a próxima planilha “somente alterados” compara o conteúdo de hoje com o do último envio confirmado.</p>
        <div className="flex flex-wrap items-center gap-2">
          <Button loading={!!prog} onClick={() => void baseline()} title="Para o primeiro envio incremental não levar o que já está no Omie"><FolderSync className="size-4" aria-hidden />Considerar o que veio do Omie como já enviado</Button>
          {prog && <span className="text-ink-500">{prog}…</span>}
        </div>
        {q.isLoading ? <Spinner /> : !(q.data ?? []).length ? <p className="py-6 text-center text-ink-500">Nenhum envio registrado ainda.</p> : (
          <table className="w-full text-[12.5px]">
            <thead><tr className="text-left text-[11px] uppercase tracking-wide text-ink-500"><th className="py-1 pr-2">Envio</th><th className="pr-2">Gerado em</th><th className="pr-2">Tipo</th><th className="pr-2 text-right">Registros</th><th className="pr-2">Por</th><th className="pr-2">Situação</th><th /></tr></thead>
            <tbody>{(q.data ?? []).flatMap((e) => [linha(e), ...(ver === e.id ? [<tr key={`i${e.id}`}><td colSpan={7} className="bg-ink-50 px-3 py-2 text-[12px] text-ink-600">{itens.isLoading ? 'Carregando…' : (itens.data ?? []).map((i) => `${i.chave}${i.situacao === 'novo' ? ' (novo)' : i.situacao === 'alterado' ? ' (alterado)' : ''}`).join(' · ') || 'Sem itens.'}</td></tr>] : [])])}</tbody>
          </table>
        )}
      </div>
    </Modal>
  )
}

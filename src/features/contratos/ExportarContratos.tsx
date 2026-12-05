import { useMemo, useState } from 'react'
import { Download } from 'lucide-react'
import { carregarDadosExport } from '@/data/contratosExport'
import type { ContratoEnvio, ContratoLinha } from '@/data/contratosCad'
import { Button, Modal } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { exportarXlsx } from '@/lib/exportXlsx'
import { int } from '@/lib/format'
import { usePersistentState } from '@/lib/usePersistentState'
import { COLUNAS_EXPORT, COLUNAS_PADRAO, colunasPorChave, GRUPOS_EXPORT, MODELOS_EXPORT } from './colunasExport'

const validas = new Set(COLUNAS_EXPORT.map((c) => c.chave))

/** Exportação dos contratos em Excel com as colunas à escolha (índice e tipo de renovação, datas, valores, faturamento…), além da planilha no modelo do Omie. */
export function ExportarContratos({ contratos, envio, onClose }: { contratos: ContratoLinha[]; envio: Map<string, ContratoEnvio>; onClose: () => void }) {
  const toast = useToast()
  const [escolhidas, setEscolhidas] = usePersistentState<string[]>('profin:contratos:export:colunas', COLUNAS_PADRAO, (v) => Array.isArray(v) && v.every((x) => typeof x === 'string'))
  const [gerando, setGerando] = useState(false)
  const marcadas = useMemo(() => new Set(escolhidas.filter((c) => validas.has(c))), [escolhidas])
  const alterna = (chave: string) => setEscolhidas((a) => { const s = new Set(a); if (s.has(chave)) s.delete(chave); else s.add(chave); return [...s] })
  const grupoTodo = (grupo: string, ligar: boolean) => setEscolhidas((a) => { const s = new Set(a); for (const c of COLUNAS_EXPORT.filter((x) => x.grupo === grupo)) { if (ligar) s.add(c.chave); else s.delete(c.chave) } return [...s] })

  const gera = async () => {
    const colunas = colunasPorChave([...marcadas])   // na ordem do catálogo
    if (!colunas.length) { toast('Escolha pelo menos uma coluna.', 'error'); return }
    setGerando(true)
    try {
      const dados = await carregarDadosExport(contratos, envio, colunas.some((c) => c.servicos))
      await exportarXlsx('profin-contratos', dados, colunas.map((c) => ({ titulo: c.titulo, valor: c.valor, largura: c.largura })), 'Contratos')
      toast(`Planilha gerada: ${int(dados.length)} contrato(s), ${int(colunas.length)} coluna(s)`)
    } catch (e) { toast(e instanceof Error ? e.message : 'Não foi possível gerar a planilha', 'error') } finally { setGerando(false) }
  }

  return (
    <Modal open onClose={onClose} size="lg" title="Exportar contratos (colunas à escolha)"
      footer={<><Button onClick={onClose}>Fechar</Button>
        <Button variant="primary" loading={gerando} disabled={!contratos.length || !marcadas.size} onClick={() => void gera()}><Download className="size-4" aria-hidden />Exportar {int(contratos.length)} contrato(s) · {int(marcadas.size)} coluna(s)</Button></>}>
      <div className="space-y-4 text-[13px]">
        <p className="text-ink-600">Escolha quais informações vão para o Excel. Vão os contratos <b>marcados</b> na lista ou, sem marcação, os da <b>lista atual</b> (com os filtros). A planilha no modelo do Omie continua em “Gerar planilha para o Omie”. A escolha fica guardada neste navegador.</p>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-ink-500">Atalhos:</span>
          {MODELOS_EXPORT.map((m) => <Button key={m.rotulo} size="sm" onClick={() => setEscolhidas(m.chaves)}>{m.rotulo}</Button>)}
          <Button size="sm" variant="ghost" onClick={() => setEscolhidas(COLUNAS_EXPORT.map((c) => c.chave))}>Todas</Button>
          <Button size="sm" variant="ghost" onClick={() => setEscolhidas([])}>Nenhuma</Button>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {GRUPOS_EXPORT.map((g) => {
            const cols = COLUNAS_EXPORT.filter((c) => c.grupo === g); const n = cols.filter((c) => marcadas.has(c.chave)).length
            return (
              <fieldset key={g} className="space-y-1.5 rounded-lg border border-ink-100 p-3">
                <legend className="px-1 text-[12px] font-semibold uppercase tracking-wide text-ink-500">{g}</legend>
                <label className="flex items-center gap-2 font-medium"><input type="checkbox" className="size-4 accent-brand-600" checked={n === cols.length} ref={(el) => { if (el) el.indeterminate = n > 0 && n < cols.length }} onChange={() => grupoTodo(g, n < cols.length)} />Todo o grupo <span className="tabular text-[12px] font-normal text-ink-400">{n}/{cols.length}</span></label>
                {cols.map((c) => (
                  <label key={c.chave} className="flex items-center gap-2 pl-5"><input type="checkbox" className="size-4 accent-brand-600" checked={marcadas.has(c.chave)} onChange={() => alterna(c.chave)} />{c.titulo}</label>
                ))}
              </fieldset>
            )
          })}
        </div>
      </div>
    </Modal>
  )
}

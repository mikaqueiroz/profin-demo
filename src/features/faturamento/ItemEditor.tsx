import { useEffect, useRef, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { atualizarItem, atualizarServicoContrato, excluirItens, useFatHistorico, useFatItens, useFatMotivosCancelamento, type FaixaModo, type FatItem, recalcular } from '@/data/faturamentoCalc'
import { Badge, Button, Field, Input, Modal, Select, Textarea } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { brl, dateBR } from '@/lib/format'
import { TIPOS_PROJETO } from '@/data/faturamentoCalc'
import { PrecoPorModo } from './PrecoPorModo'
import { CampoServico, useCatalogoServicos } from './CampoServico'
import { invalidarFaturamento } from '@/data/invalidar'
import { confirmar } from '@/components/Dialogo'

const STATUS = ['ATIVO', 'INATIVO']   // o serviço é só ativo ou inativo; suspenso e cancelado são do contrato
const MODOS = ['PLACA-FAIXA', 'PLACA-FIXO', 'VALOR FIXO', 'POR KIT', 'COLABORADOR', 'SEM COBRANÇA', 'PLACA/COLABORADOR']
const PROJETOS: readonly string[] = TIPOS_PROJETO

type Form = Record<string, string>
const NUM = ['valor_fixo', 'placa_fixo', 'fx1_qtd', 'fx1_valor', 'fx2_qtd', 'fx2_valor', 'fx3_qtd', 'fx3_valor', 'fx4_qtd', 'fx4_valor', 'fx5_qtd', 'fx5_valor', 'kit_valor', 'kit_qtd'] as const
const aForm = (i: FatItem): Form => ({
  status: i.status ?? '', modo: i.modo ?? '', projeto_omie: i.projeto_omie ?? '', contrato: i.contrato ?? '', codigo_produto: i.codigo_produto ?? '', produto: i.produto ?? '', inicio_cobranca: i.inicio_cobranca ?? '',
  ...Object.fromEntries(NUM.map((k) => [k, i[k] == null ? '' : String(i[k])])), desconto_pct: i.desconto_pct == null ? '' : String(Math.round(i.desconto_pct * 10000) / 100),
  desconto_inicio: i.desconto_inicio ?? '', desconto_fim: i.desconto_fim ?? '', observacao: i.observacao ?? '',
  cancelamento_data: i.cancelamento_data ?? '', cancelamento_motivo: i.cancelamento_motivo ?? '', cancelamento_obs: i.cancelamento_obs ?? '',
})
const num = (s: string) => { const t = s.trim().replace(',', '.'); if (t === '') return null; const n = Number(t); return Number.isFinite(n) ? n : null }

/** Correção do cadastro de um item (status, modo, preços, faixas, kit, soma de placas, desconto com vigência, observação). */
export interface RevisaoItem { modo: string | null; motivo: string; categoria: 'aplicar' | 'revisar' | 'conflito'; posicao?: string; temProximo?: boolean; onProximo?: () => void }
export function ItemEditor({ item, competencia, onClose, revisao }: { item: FatItem | null; competencia: string; onClose: () => void; revisao?: RevisaoItem }) {
  const avancar = useRef(false)
  const [paraTodas, setParaTodas] = useState(false)   // aplicar o modo e o preço a todas as unidades do mesmo serviço no contrato
  const todosItens = useFatItens().data
  const qc = useQueryClient()
  const toast = useToast()
  const [f, setF] = useState<Form>({})
  const motivos = useFatMotivosCancelamento().data ?? []
  const catalogo = useCatalogoServicos()
  const [porUnidade, setPorUnidade] = useState(false)
  const [faixaModo, setFaixaModo] = useState<FaixaModo>('SUBSTITUI')
  const [faixa1, setFaixa1] = useState(false)
  const [revisado, setRevisado] = useState(false)
  useEffect(() => { if (item) { setF(aForm(item)); setPorUnidade(!!item.faixa_por_unidade); setFaixaModo(item.faixa_modo ?? 'SUBSTITUI'); setFaixa1(!!item.faixa1_por_placa); setRevisado(item.revisado); setParaTodas(false) } }, [item])
  const set = (k: string, v: string) => setF((x) => ({ ...x, [k]: v }))
  // vindo da revisão dos modos: abre já no campo do modo (ou no preço, se o item tem mais de um tipo de preço)
  useEffect(() => { if (item && revisao) { const t = setTimeout(() => document.getElementById(revisao.categoria === 'conflito' ? 'item-preco' : 'item-modo')?.focus(), 80); return () => clearTimeout(t) } }, [item?.id, revisao?.categoria]) // eslint-disable-line react-hooks/exhaustive-deps

  const salvar = useMutation({
    mutationFn: async () => {
      if (!item) return
      const campos: Record<string, unknown> = {
        status: f.status || null, modo: f.modo || null, projeto_omie: f.projeto_omie || null, contrato: f.contrato.trim() || null, codigo_produto: f.codigo_produto.trim() || null, produto: f.produto.trim() || null,
        inicio_cobranca: f.inicio_cobranca || null, faixa_por_unidade: porUnidade, faixa_modo: faixaModo, faixa1_por_placa: faixa1, revisado, observacao: f.observacao.trim() || null,
        desconto_pct: num(f.desconto_pct) == null ? null : (num(f.desconto_pct) as number) / 100, desconto_inicio: f.desconto_inicio || null, desconto_fim: f.desconto_fim || null,
      }
      for (const k of NUM) campos[k] = num(f[k])
      if (f.status === 'INATIVO' || f.status === 'CANCELADO') { campos.cancelamento_data = f.cancelamento_data || null; campos.cancelamento_motivo = f.cancelamento_motivo || null; campos.cancelamento_obs = f.cancelamento_obs.trim() || null }
      if (paraTodas && item.contrato && item.codigo_produto) {
        // o que é do SERVIÇO (modo, preços, faixa, desconto) vai para todas as unidades do contrato; o que é DESTE item (status, observação, início, revisado, cancelamento) fica só nele
        const doItem = new Set(['status', 'observacao', 'inicio_cobranca', 'revisado', 'cancelamento_data', 'cancelamento_motivo', 'cancelamento_obs', 'contrato', 'codigo_produto', 'projeto_omie', 'kit_qtd'])
        const doServico = Object.fromEntries(Object.entries(campos).filter(([k]) => !doItem.has(k)))
        await atualizarServicoContrato(item.contrato, item.codigo_produto, doServico, null, ['ATIVO'])
        const soDele = Object.fromEntries(Object.entries(campos).filter(([k]) => doItem.has(k) && k !== 'contrato' && k !== 'codigo_produto' && k !== 'projeto_omie'))
        await atualizarItem(item.id, soDele as Partial<FatItem>)
      } else await atualizarItem(item.id, campos as Partial<FatItem>)
      await recalcular(competencia)   // o cálculo é rápido; se o uso do mês ainda não foi importado, só salva
    },
    onSuccess: async () => { await invalidarFaturamento(qc); toast(paraTodas ? `Serviço atualizado em ${qtdServico} unidade(s) do contrato e faturamento recalculado` : 'Cadastro corrigido e faturamento recalculado'); if (avancar.current && revisao?.onProximo) { avancar.current = false; revisao.onProximo() } else onClose() },
    onError: (e) => { avancar.current = false; toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error') },
  })

  const excluir = useMutation({
    mutationFn: async () => { if (!item) return { excluidos: 0, inativados: 0 }; const r = await excluirItens([item.id]); await recalcular(competencia); return r },
    onSuccess: async (r) => { await invalidarFaturamento(qc); toast(r.inativados ? 'O item cobrou no mês anterior: ficou INATIVO até o ciclo fechar' : 'Item excluído (arquivado)'); onClose() },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível excluir', 'error'),
  })
  if (!item) return null
  const qtdServico = (todosItens ?? []).filter((i) => i.contrato === item.contrato && i.codigo_produto === item.codigo_produto && i.status === 'ATIVO').length
  const campo = (k: string, label: string, tipo: 'text' | 'date' = 'text') => (
    <Field label={label}><Input type={tipo} inputMode={tipo === 'text' && (NUM as readonly string[]).includes(k) ? 'decimal' : undefined} value={f[k] ?? ''} onChange={(e) => set(k, e.target.value)} /></Field>
  )
  return (
    <Modal open onClose={onClose} title={`Corrigir item · ${item.empresa ?? ''} / ${item.unidade ?? ''}`} size="lg"
      footer={<><Button variant="ghost" className="mr-auto" loading={excluir.isPending} onClick={() => { void confirmar('Excluir este item do cadastro? Fica arquivado (dá para restaurar); se cobrou no mês anterior, fica INATIVO até o ciclo fechar.').then((ok) => { if (ok) { excluir.mutate(); } })}}><Trash2 className="size-4" aria-hidden />Excluir item</Button><Button onClick={onClose}>Cancelar</Button><Button variant={revisao?.temProximo ? 'secondary' : 'primary'} loading={salvar.isPending && !avancar.current} onClick={() => { avancar.current = false; salvar.mutate() }}>Salvar e recalcular</Button>{revisao?.temProximo && <Button variant="primary" loading={salvar.isPending && avancar.current} onClick={() => { avancar.current = true; salvar.mutate() }}>Salvar e ir para o próximo</Button>}</>}>
      <div className="space-y-4 text-[13px]">
        {revisao && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-amber-900">
            <span className="min-w-0 flex-1"><b>{revisao.categoria === 'conflito' ? 'Conflito de preço' : 'Revisar o modo'}{revisao.posicao ? ` · ${revisao.posicao}` : ''}:</b> {revisao.motivo}</span>
            {revisao.modo && f.modo !== revisao.modo && <Button size="sm" onClick={() => set('modo', revisao.modo as string)}>Usar {revisao.modo}</Button>}
          </div>
        )}
        <p className="text-ink-600">Contrato <b>{item.contrato ?? '—'}</b> · serviço <b>{item.codigo_produto ?? '—'}</b> {item.produto ?? ''}. Itens corrigidos aqui não são sobrescritos quando a planilha for importada de novo.</p>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Status"><Select value={f.status ?? ''} onChange={(e) => set('status', e.target.value)}><option value="">—</option>{[...STATUS, ...(f.status && !STATUS.includes(f.status) ? [f.status] : [])].map((s) => <option key={s}>{s}</option>)}</Select></Field>
          <Field label="Modo de cobrança"><Select id="item-modo" value={f.modo ?? ''} onChange={(e) => set('modo', e.target.value)}><option value="">—</option>{MODOS.map((s) => <option key={s}>{s}</option>)}</Select></Field>
          <Field label="Tipo no Omie (projeto)" hint={item.contrato ? 'É do contrato: troque em Contratos e serviços.' : undefined}><Select value={f.projeto_omie ?? ''} disabled={!!item.contrato} onChange={(e) => set('projeto_omie', e.target.value)}><option value="">—</option>{PROJETOS.map((s) => <option key={s}>{s}</option>)}</Select></Field>
          {campo('contrato', 'Contrato (Omie)')}{campo('inicio_cobranca', 'Início da cobrança', 'date')}
        </div>
        <div className="grid gap-3 sm:grid-cols-4">
          <CampoServico codigo={f.codigo_produto ?? ''} nome={f.produto ?? ''} catalogo={catalogo} onChange={(c, n) => setF((x) => ({ ...x, codigo_produto: c, produto: n }))} />
        </div>
        {(f.status === 'INATIVO' || f.status === 'CANCELADO') && (
          <div className="rounded-lg border border-ink-100 p-3">
            <h3 className="mb-2 text-[12px] font-semibold uppercase tracking-wide text-ink-500">Cancelamento</h3>
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="Motivo" hint={f.cancelamento_motivo ? undefined : 'Escolha o motivo da lista do Financeiro.'}>
                <Select value={f.cancelamento_motivo ?? ''} onChange={(e) => set('cancelamento_motivo', e.target.value)}>
                  <option value="">Não informado</option>
                  {f.cancelamento_motivo && !motivos.some((m) => m.motivo === f.cancelamento_motivo) && <option value={f.cancelamento_motivo}>{f.cancelamento_motivo} (anterior)</option>}
                  {motivos.map((m) => <option key={m.motivo} value={m.motivo}>{m.motivo}</option>)}
                </Select>
              </Field>
              {campo('cancelamento_data', 'Data do cancelamento', 'date')}
              {campo('cancelamento_obs', 'Observação do cancelamento')}
            </div>
          </div>
        )}
        <div>
          <h3 id="item-preco" tabIndex={-1} className="mb-1 text-[12px] font-semibold uppercase tracking-wide text-ink-500 outline-none">Preço do modo {f.modo || '—'}</h3>
          <PrecoPorModo modo={f.modo ?? ''} valor={(k) => f[k] ?? ''} onChange={set} faixaModo={faixaModo} onFaixaModo={setFaixaModo} faixa1PorPlaca={faixa1} onFaixa1PorPlaca={setFaixa1} />
        </div>
        {item.contrato && item.codigo_produto && qtdServico > 1 && (
          <label className="flex items-start gap-2 rounded-lg border border-brand-200 bg-brand-25 p-3"><input type="checkbox" className="mt-0.5 size-4 accent-brand-600" checked={paraTodas} onChange={(e) => setParaTodas(e.target.checked)} />
            <span><b>Aplicar o modo e o preço a todas as unidades deste serviço no contrato</b> ({qtdServico} unidades ativas de {item.codigo_produto} no contrato {item.contrato}). Vale para modo, preços, faixas, desconto e regra de soma; status, observação e início da cobrança continuam só neste item.</span></label>
        )}
        <div className="grid gap-3 sm:grid-cols-3">
          {campo('desconto_pct', 'Desconto (%)')}{campo('desconto_inicio', 'Desconto desde', 'date')}{campo('desconto_fim', 'Desconto até', 'date')}
        </div>
        {f.modo === 'PLACA-FAIXA' && (
          <label className="flex items-start gap-2 rounded-lg bg-brand-50 p-3"><input type="checkbox" className="mt-0.5 size-4 accent-brand-600" checked={porUnidade} onChange={(e) => setPorUnidade(e.target.checked)} />
            <span><b>Regra:</b> as placas de todas as unidades do mesmo contrato e serviço são somadas e a faixa vale para o total (cobra uma vez; o preço fica num item só). <b>Exceção:</b> marque para esta unidade pagar a própria faixa.</span></label>
        )}
        <Field label="Observação"><Textarea value={f.observacao ?? ''} onChange={(e) => set('observacao', e.target.value)} /></Field>
        <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-brand-600" checked={revisado} onChange={(e) => setRevisado(e.target.checked)} />Item revisado (some das exceções de observação)</label>
        <Historico itemId={item.id} />
      </div>
    </Modal>
  )
}

const ROTULO: Record<string, string> = { status: 'Status', modo: 'Modo', projeto_omie: 'Tipo no Omie', contrato: 'Contrato', codigo_produto: 'Serviço', produto: 'Nome do serviço', inicio_cobranca: 'Início da cobrança', cancelamento_motivo: 'Motivo do cancelamento', cancelamento_data: 'Data do cancelamento',
  valor_fixo: 'Valor fixo', placa_fixo: 'Valor por placa', kit_valor: 'Valor do kit', kit_qtd: 'Qtd. de kits', soma_grupo: 'Soma de placas', faixa_por_unidade: 'Faixa por unidade (exceção)', faixa_modo: 'Faixa acima do piso', faixa1_por_placa: 'Primeira faixa por placa', desconto_pct: 'Desconto', desconto_inicio: 'Desconto desde', desconto_fim: 'Desconto até' }
export const rotulo = (k: string) => ROTULO[k] ?? k.replace(/^fx(d)_qtd$/, 'FX$1 até (placas)').replace(/^fx(d)_valor$/, 'FX$1 valor')
export const mostra = (k: string, v: unknown) => {
  if (v == null || v === '') return '—'
  if (typeof v === 'boolean') return v ? 'sim' : 'não'
  if (k === 'faixa_modo') return v === 'ADICIONAL' ? 'adicional (piso + excedente)' : 'substitui a anterior'
  if (k === 'desconto_pct') return `${Math.round(Number(v) * 10000) / 100}%`
  if (/valor|placa_fixo/.test(k) && !Number.isNaN(Number(v))) return brl(Number(v))
  if (/^\d{4}-\d{2}-\d{2}/.test(String(v))) return dateBR(String(v))
  return String(v)
}

/** O que foi contratado e por qual valor ao longo do tempo: cada mudança de status, modo, preço, faixa ou desconto, com quem fez e quando. */
function Historico({ itemId }: { itemId: number }) {
  const h = useFatHistorico(itemId)
  const L = h.data ?? []
  return (
    <details className="rounded-lg border border-ink-100 p-3">
      <summary className="cursor-pointer text-[12px] font-semibold uppercase tracking-wide text-ink-500">Histórico do contratado ({L.length})</summary>
      <div className="mt-2 space-y-2">
        {h.isLoading ? <p className="text-ink-500">Carregando…</p> : !L.length ? <p className="text-ink-500">Sem mudanças registradas neste item desde que o histórico foi ativado.</p> : L.map((x) => (
          <div key={x.id} className="rounded-md bg-ink-50 p-2">
            <div className="mb-1 flex flex-wrap items-center gap-2 text-[12px] text-ink-600"><b>{dateBR(x.em)}</b><span>{x.por_nome ?? 'sistema'}</span><Badge tone={x.origem === 'profin' ? 'brand' : 'neutral'}>{x.acao === 'criado' ? 'cadastro no ProFin' : x.origem === 'profin' ? 'corrigido no ProFin' : 'importação da planilha'}</Badge></div>
            <ul className="text-[12.5px]">{Object.entries(x.mudancas).map(([k, v]) => <li key={k}>{rotulo(k)}: {x.acao === 'criado' ? <b>{mostra(k, v.para)}</b> : <>{mostra(k, v.de)} → <b>{mostra(k, v.para)}</b></>}</li>)}</ul>
          </div>
        ))}
      </div>
    </details>
  )
}

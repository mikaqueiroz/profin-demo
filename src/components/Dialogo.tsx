import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, HelpCircle } from 'lucide-react'
import { Button, Modal } from '@/components/ui'

// Confirmações e perguntas do ProFin, no lugar das janelas do navegador (“OK / Cancelar”).
// Uso, de qualquer lugar (sem hook):   if (await confirmar('Excluir este item?')) …    /    const motivo = await perguntar('Motivo:', { obrigatorio: true })

interface PedidoConfirmar { tipo: 'confirmar'; mensagem: string; titulo: string; rotulo: string; perigo: boolean; resolver: (ok: boolean) => void }
interface PedidoPerguntar { tipo: 'perguntar'; mensagem: string; titulo: string; rotulo: string; obrigatorio: boolean; minimo: number; placeholder?: string; inicial: string; resolver: (v: string | null) => void }
interface OpcaoEscolha { valor: string; rotulo: string; descricao?: string; destaque?: boolean }
interface PedidoEscolher { tipo: 'escolher'; mensagem: string; titulo: string; opcoes: OpcaoEscolha[]; resolver: (v: string | null) => void }
type Pedido = PedidoConfirmar | PedidoPerguntar | PedidoEscolher

let abrir: ((p: Pedido) => void) | null = null

/** Ações que desfazem ou apagam algo ganham o botão vermelho e um título de alerta. */
const PERIGO = /\b(excluir|exclu[ií]r|remover|apagar|descartar|desativar|desvincular|encerrar|reabrir|desfaz|dispensar|cancelar|retirar|limpar)\b/i

export interface OpcoesConfirmar { titulo?: string; confirmar?: string; perigo?: boolean }

/** Pergunta “tem certeza?”. Devolve true se a pessoa confirmou. Texto com \n\n vira parágrafos. */
export function confirmar(mensagem: string, o: OpcoesConfirmar = {}): Promise<boolean> {
  const perigo = o.perigo ?? PERIGO.test(mensagem)
  return new Promise((resolver) => {
    if (!abrir) { resolver(window.confirm(mensagem)); return }   // sem o host montado (testes), cai na janela do navegador
    abrir({ tipo: 'confirmar', mensagem, titulo: o.titulo ?? (perigo ? 'Confirmar esta ação?' : 'Confirmar'), rotulo: o.confirmar ?? (perigo ? 'Sim, continuar' : 'Confirmar'), perigo, resolver })
  })
}

export interface OpcoesPerguntar { titulo?: string; confirmar?: string; obrigatorio?: boolean; minimo?: number; placeholder?: string; inicial?: string }

/** Pede um texto (motivo, justificativa). Devolve o texto, ou null se a pessoa cancelou. */
export function perguntar(mensagem: string, o: OpcoesPerguntar = {}): Promise<string | null> {
  return new Promise((resolver) => {
    if (!abrir) { resolver(window.prompt(mensagem, o.inicial ?? '')); return }
    abrir({ tipo: 'perguntar', mensagem, titulo: o.titulo ?? 'Informe', rotulo: o.confirmar ?? 'Confirmar', obrigatorio: o.obrigatorio ?? false, minimo: o.minimo ?? 0, placeholder: o.placeholder, inicial: o.inicial ?? '', resolver })
  })
}

export interface OpcoesEscolher { titulo?: string; opcoes: OpcaoEscolha[] }

/** Pergunta com mais de duas saídas (ex.: substituir ou manter nos dois). Devolve o `valor` da opção escolhida, ou null se a pessoa cancelou. */
export function escolher(mensagem: string, o: OpcoesEscolher): Promise<string | null> {
  return new Promise((resolver) => {
    if (!abrir) { resolver(null); return }
    abrir({ tipo: 'escolher', mensagem, titulo: o.titulo ?? 'Escolha', opcoes: o.opcoes, resolver })
  })
}

/** Montado uma vez, na raiz do app: mostra um pedido por vez (os seguintes esperam na fila). */
export function DialogoHost() {
  const [fila, setFila] = useState<Pedido[]>([])
  useEffect(() => { abrir = (p) => setFila((f) => [...f, p]); return () => { abrir = null } }, [])
  const atual = fila[0]
  if (!atual) return null
  const encerra = () => setFila((f) => f.slice(1))
  if (atual.tipo === 'escolher') return <Escolher key={fila.length + atual.mensagem} p={atual} onFim={(v) => { atual.resolver(v); encerra() }} />
  return atual.tipo === 'confirmar'
    ? <Confirmar key={fila.length + atual.mensagem} p={atual} onFim={(ok) => { atual.resolver(ok); encerra() }} />
    : <Perguntar key={fila.length + atual.mensagem} p={atual} onFim={(v) => { atual.resolver(v); encerra() }} />
}

function Escolher({ p, onFim }: { p: PedidoEscolher; onFim: (v: string | null) => void }) {
  return (
    <Modal open onClose={() => onFim(null)} title={p.titulo} footer={<Button onClick={() => onFim(null)}>Cancelar</Button>}>
      <div className="space-y-3">
        <Paragrafos texto={p.mensagem} />
        <div className="space-y-2">
          {p.opcoes.map((o) => (
            <button key={o.valor} type="button" onClick={() => onFim(o.valor)}
              className={(o.destaque ? 'border-brand-600 bg-brand-25 ' : 'border-ink-200 bg-white ') + 'w-full rounded-xl border px-4 py-3 text-left transition-colors hover:border-brand-500 hover:bg-brand-25 active:scale-[0.99]'}>
              <span className="block text-[14px] font-semibold text-ink-900">{o.rotulo}</span>
              {o.descricao && <span className="mt-0.5 block text-[12.5px] text-ink-600">{o.descricao}</span>}
            </button>
          ))}
        </div>
      </div>
    </Modal>
  )
}

function Paragrafos({ texto }: { texto: string }) {
  return <div className="space-y-2 text-[13.5px] leading-relaxed text-ink-700">{texto.split(/\n{2,}/).map((t, i) => <p key={i} className="whitespace-pre-line">{t}</p>)}</div>
}

function Confirmar({ p, onFim }: { p: PedidoConfirmar; onFim: (ok: boolean) => void }) {
  const ref = useRef<HTMLButtonElement>(null)
  useEffect(() => { ref.current?.focus() }, [])
  return (
    <Modal open onClose={() => onFim(false)} title={p.titulo}
      footer={<><Button onClick={() => onFim(false)}>Cancelar</Button><button ref={ref} type="button" onClick={() => onFim(true)}
        className={p.perigo ? 'inline-flex h-10 items-center justify-center rounded-lg bg-danger-600 px-4 text-sm font-medium text-white shadow-sm hover:bg-danger-700 active:scale-[0.98] max-sm:h-11' : 'inline-flex h-10 items-center justify-center rounded-lg bg-brand-600 px-4 text-sm font-medium text-white shadow-sm hover:bg-brand-700 active:scale-[0.98] max-sm:h-11'}>{p.rotulo}</button></>}>
      <div className="flex gap-3">
        {p.perigo ? <AlertTriangle className="mt-0.5 size-5 shrink-0 text-danger-600" aria-hidden /> : <HelpCircle className="mt-0.5 size-5 shrink-0 text-brand-600" aria-hidden />}
        <Paragrafos texto={p.mensagem} />
      </div>
    </Modal>
  )
}

function Perguntar({ p, onFim }: { p: PedidoPerguntar; onFim: (v: string | null) => void }) {
  const [v, setV] = useState(p.inicial)
  const ok = v.trim().length >= Math.max(p.minimo, p.obrigatorio ? 1 : 0)
  return (
    <Modal open onClose={() => onFim(null)} title={p.titulo}
      footer={<><Button onClick={() => onFim(null)}>Cancelar</Button><Button variant="primary" disabled={!ok} motivo={p.minimo ? `Escreva ao menos ${p.minimo} caracteres` : 'Escreva o texto para continuar'} onClick={() => onFim(v.trim())}>{p.rotulo}</Button></>}>
      <div className="space-y-3">
        <Paragrafos texto={p.mensagem} />
        <textarea autoFocus value={v} onChange={(e) => setV(e.target.value)} rows={3} placeholder={p.placeholder}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && ok) onFim(v.trim()) }}
          className="w-full rounded-lg border border-ink-200 bg-white px-3 py-2 text-sm outline-none focus:border-brand-500" />
        {p.minimo > 0 && <p className={ok ? 'text-[12px] text-ink-500' : 'text-[12px] text-orange-700'}>{v.trim().length} de {p.minimo} caracteres no mínimo</p>}
      </div>
    </Modal>
  )
}

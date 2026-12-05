import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, X } from 'lucide-react'
import { cn } from '@/lib/format'

export interface ItemCombobox { valor: string; /** texto principal (ex.: o código SRV) */ rotulo: string; /** complemento (ex.: o nome do serviço) */ detalhe?: string }

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/**
 * Seleção com busca, no padrão que as pessoas já conhecem: clique no campo, a lista abre logo abaixo com tudo, digite para filtrar
 * (por código ou por parte do nome, em qualquer ordem), use as setas e Enter ou clique para escolher. A lista fica por cima da janela
 * (não é cortada pela rolagem do formulário) e cada linha mostra o código em destaque e o nome ao lado.
 */
export function Combobox({ itens, valor, onChange, placeholder = 'Escolha…', disabled, ariaLabel, vazio = 'Nada encontrado' }: {
  itens: ItemCombobox[]; valor: string; onChange: (valor: string, item: ItemCombobox | null) => void; placeholder?: string; disabled?: boolean; ariaLabel?: string; vazio?: string
}) {
  const id = useId()
  const [aberto, setAberto] = useState(false)
  const [q, setQ] = useState('')
  const [ativo, setAtivo] = useState(0)
  const caixa = useRef<HTMLDivElement>(null)
  const campo = useRef<HTMLInputElement>(null)
  const lista = useRef<HTMLUListElement>(null)
  const [pos, setPos] = useState<{ top: number; left: number; width: number; acima: boolean } | null>(null)
  const atual = itens.find((i) => i.valor === valor) ?? null
  const filtrados = useMemo(() => {
    const termos = norm(q).split(/\s+/).filter(Boolean)
    if (!termos.length) return itens
    return itens.filter((i) => { const t = norm(`${i.rotulo} ${i.detalhe ?? ''}`); return termos.every((x) => t.includes(x)) })
  }, [itens, q])

  const posiciona = () => {
    const r = campo.current?.getBoundingClientRect(); if (!r) return
    const abaixo = window.innerHeight - r.bottom; const acima = abaixo < 260 && r.top > abaixo
    setPos({ top: acima ? r.top - 4 : r.bottom + 4, left: r.left, width: r.width, acima })
  }
  useLayoutEffect(() => { if (aberto) posiciona() }, [aberto, q]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!aberto) return
    const fora = (e: MouseEvent) => { const t = e.target as Node; if (!caixa.current?.contains(t) && !lista.current?.parentElement?.contains(t)) fecha() }
    const reposiciona = () => posiciona()
    document.addEventListener('mousedown', fora); window.addEventListener('resize', reposiciona); window.addEventListener('scroll', reposiciona, true)
    return () => { document.removeEventListener('mousedown', fora); window.removeEventListener('resize', reposiciona); window.removeEventListener('scroll', reposiciona, true) }
  }, [aberto]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setAtivo(0) }, [q, aberto])
  useEffect(() => { lista.current?.querySelector('[data-ativo="true"]')?.scrollIntoView({ block: 'nearest' }) }, [ativo, aberto])

  const fecha = () => { setAberto(false); setQ('') }
  const escolhe = (i: ItemCombobox) => { onChange(i.valor, i); fecha(); campo.current?.blur() }
  const teclas = (e: React.KeyboardEvent) => {
    if (!aberto && (e.key === 'ArrowDown' || e.key === 'Enter')) { e.preventDefault(); setAberto(true); return }
    if (!aberto) return
    if (e.key === 'ArrowDown') { e.preventDefault(); setAtivo((a) => Math.min(a + 1, filtrados.length - 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setAtivo((a) => Math.max(a - 1, 0)) }
    else if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); if (filtrados[ativo]) escolhe(filtrados[ativo]) }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); fecha() }
    else if (e.key === 'Tab') fecha()
  }
  const texto = aberto ? q : atual ? (atual.detalhe ? `${atual.rotulo} · ${atual.detalhe}` : atual.rotulo) : ''

  return (
    <div ref={caixa} className="relative">
      <input ref={campo} role="combobox" aria-expanded={aberto} aria-controls={`${id}-lista`} aria-autocomplete="list" aria-label={ariaLabel} autoComplete="off" disabled={disabled}
        value={texto} placeholder={aberto && atual ? `${atual.rotulo} · ${atual.detalhe ?? ''}` : placeholder}
        onFocus={() => { if (!disabled) setAberto(true) }} onClick={() => { if (!disabled) setAberto(true) }} onChange={(e) => { setQ(e.target.value); setAberto(true) }} onKeyDown={teclas}
        className={cn('h-10 w-full rounded-lg border border-ink-200 bg-white pl-3 pr-16 text-sm outline-none transition-colors placeholder:text-ink-400 focus:border-brand-500 disabled:bg-ink-50 disabled:text-ink-400', aberto && 'border-brand-500')} />
      <div className="absolute inset-y-0 right-1.5 flex items-center gap-0.5">
        {atual && !disabled && <button type="button" tabIndex={-1} aria-label="Limpar a escolha" onMouseDown={(e) => e.preventDefault()} onClick={() => { onChange('', null); setQ(''); campo.current?.focus() }} className="rounded p-1 text-ink-400 hover:bg-ink-100 hover:text-ink-700"><X className="size-4" aria-hidden /></button>}
        <button type="button" tabIndex={-1} aria-label={aberto ? 'Fechar a lista' : 'Abrir a lista'} disabled={disabled} onMouseDown={(e) => e.preventDefault()} onClick={() => { if (aberto) fecha(); else { setAberto(true); campo.current?.focus() } }} className="rounded p-1 text-ink-400 hover:bg-ink-100 disabled:opacity-50"><ChevronDown className={cn('size-4 transition-transform', aberto && 'rotate-180')} aria-hidden /></button>
      </div>
      {aberto && pos && createPortal(
        <div style={{ position: 'fixed', top: pos.acima ? undefined : pos.top, bottom: pos.acima ? window.innerHeight - pos.top : undefined, left: pos.left, width: pos.width, zIndex: 80 }}
          className="overflow-hidden rounded-xl border border-ink-200 bg-white shadow-xl">
          <ul ref={lista} id={`${id}-lista`} role="listbox" className="scroll-thin max-h-72 overflow-y-auto py-1">
            {filtrados.map((i, k) => (
              <li key={i.valor} role="option" aria-selected={i.valor === valor} data-ativo={k === ativo}
                onMouseEnter={() => setAtivo(k)} onMouseDown={(e) => e.preventDefault()} onClick={() => escolhe(i)}
                className={cn('flex cursor-pointer items-baseline gap-3 px-3 py-2 text-[13.5px]', k === ativo ? 'bg-brand-50' : '', i.valor === valor && 'font-medium')}>
                <span className="w-[5.5rem] shrink-0 font-semibold tabular-nums text-brand-700">{i.rotulo}</span>
                <span className="min-w-0 flex-1 text-ink-800">{i.detalhe}</span>
                {i.valor === valor && <Check className="size-4 shrink-0 text-brand-600" aria-hidden />}
              </li>
            ))}
            {!filtrados.length && <li className="px-3 py-3 text-[13px] text-ink-500">{vazio}{q.trim() ? ` para “${q.trim()}”` : ''}. Tente outra palavra ou o código (SRV).</li>}
          </ul>
          <div className="border-t border-ink-100 bg-ink-50 px-3 py-1.5 text-[11.5px] text-ink-500">{filtrados.length} de {itens.length} · use ↑ ↓ e Enter, ou clique</div>
        </div>, document.body)}
    </div>
  )
}

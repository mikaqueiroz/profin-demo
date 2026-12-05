import { useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode, type InputHTMLAttributes, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react'
import { ChevronDown, CircleHelp, Loader2, X } from 'lucide-react'
import { Link, useLocation } from 'react-router-dom'
import { SLUG_POR_ROTA } from '@/features/manual/rotas'
import { cn } from '@/lib/format'

// ── Botões ──────────────────────────────────────────────────────────────────
type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'
const VARIANTS: Record<Variant, string> = {
  primary: 'bg-brand-600 text-white shadow-sm hover:bg-brand-700 active:bg-brand-800 disabled:bg-brand-200 disabled:text-white disabled:shadow-none',
  secondary: 'bg-white text-ink-900 border border-ink-200 hover:border-ink-300 hover:bg-ink-100 active:bg-ink-200 disabled:text-ink-400 disabled:hover:bg-white disabled:hover:border-ink-200',
  ghost: 'text-ink-600 hover:bg-ink-100 active:bg-ink-200 disabled:text-ink-400 disabled:hover:bg-transparent',
  danger: 'bg-white text-danger-700 border border-danger-200 hover:bg-danger-50 active:bg-danger-200 disabled:opacity-60 disabled:hover:bg-white',
}

/**
 * Botão. Área de clique confortável (no celular ainda maior), efeito ao apertar e, quando está desabilitado, `motivo` explica por quê (aparece ao passar o mouse).
 * Enquanto `loading`, o botão fica travado com o ícone girando, para não haver clique duplo.
 */
export function Button({ variant = 'secondary', size = 'md', loading, className, children, disabled, motivo, title, ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md'; loading?: boolean; /** por que está desabilitado (dica ao passar o mouse) */ motivo?: string }) {
  const travado = !!(disabled || loading)
  return (
    <button
      {...rest}
      title={travado && motivo && !loading ? motivo : title}
      disabled={travado}
      aria-busy={loading || undefined}
      className={cn(
        'inline-flex select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-lg font-medium transition-[background-color,border-color,box-shadow,transform] duration-100 active:scale-[0.98] disabled:active:scale-100',
        size === 'sm' ? 'h-9 px-3 text-[13px] max-sm:h-10' : 'h-10 px-4 text-sm max-sm:h-11',
        VARIANTS[variant], className,
      )}
    >
      {loading && <Loader2 className="size-4 animate-spin" aria-hidden />}
      {children}
    </button>
  )
}

// ── Badges ──────────────────────────────────────────────────────────────────
export type Tone = 'neutral' | 'brand' | 'ok' | 'info' | 'warn' | 'danger' | 'dark'
const TONES: Record<Tone, string> = {
  neutral: 'bg-ink-100 text-ink-600',
  brand: 'bg-brand-100 text-brand-700',
  ok: 'bg-teal-100 text-teal-800',
  info: 'bg-teal-50 text-teal-700 ring-1 ring-inset ring-teal-200',
  warn: 'bg-orange-100 text-orange-700',
  danger: 'bg-danger-50 text-danger-700',
  dark: 'bg-ink-800 text-white',
}

export function Badge({ tone = 'neutral', className, children, title }: { tone?: Tone; className?: string; children: ReactNode; title?: string }) {
  return (
    <span title={title} className={cn('inline-flex items-center gap-1 whitespace-nowrap rounded-md px-1.5 py-0.5 text-[11px] font-semibold leading-4', TONES[tone], className)}>
      {children}
    </span>
  )
}

// ── Superfícies ─────────────────────────────────────────────────────────────
export function Card({ className, children }: { className?: string; children: ReactNode }) {
  return <section className={cn('rounded-xl border border-ink-100 bg-white', className)}>{children}</section>
}

export function CardHeader({ title, subtitle, action }: { title: ReactNode; subtitle?: ReactNode; action?: ReactNode }) {
  return (
    <header className="flex items-start justify-between gap-3 px-5 pt-4">
      <div>
        <h2 className="text-[15px] font-medium">{title}</h2>
        {subtitle && <p className="mt-0.5 text-[13px] text-ink-500">{subtitle}</p>}
      </div>
      {action}
    </header>
  )
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  const { pathname } = useLocation()
  const ajuda = SLUG_POR_ROTA[pathname]
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-[22px] font-semibold tracking-tight">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-ink-500">{subtitle}</p>}
        {ajuda && <Link to={`/manual/${ajuda}`} className="mt-1 inline-flex items-center gap-1 text-[12.5px] font-medium text-brand-700 hover:underline print:hidden"><CircleHelp className="size-3.5" aria-hidden />Como usar esta tela</Link>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export function Stat({ label, value, sub, tone, onClick, active }: { label: string; value: ReactNode; sub?: ReactNode; tone?: 'danger' | 'warn' | 'ok' | 'brand'; onClick?: () => void; active?: boolean }) {
  const Tag = onClick ? 'button' : 'div'
  return (
    <Tag
      onClick={onClick}
      className={cn(
        'rounded-xl border bg-white px-4 py-3 text-left',
        onClick && 'transition-colors hover:border-brand-400',
        active ? 'border-brand-600 ring-1 ring-brand-600' : 'border-ink-100',
      )}
    >
      <div className="text-[12px] font-medium text-ink-500">{label}</div>
      <div className={cn('tabular mt-1 font-display text-[22px] font-medium leading-7',
        tone === 'danger' && 'text-danger-700', tone === 'warn' && 'text-orange-700', tone === 'ok' && 'text-teal-700', tone === 'brand' && 'text-brand-600')}>
        {value}
      </div>
      {sub && <div className="mt-0.5 text-[12px] text-ink-500">{sub}</div>}
    </Tag>
  )
}

export function Progress({ value, target, tone = 'brand' }: { value: number; target?: number; tone?: 'brand' | 'danger' | 'warn' | 'ok' }) {
  const max = Math.max(value, target ?? 0, 1) * 1.08
  const color = { brand: 'bg-brand-600', danger: 'bg-danger-600', warn: 'bg-orange-500', ok: 'bg-teal-500' }[tone]
  return (
    <div className="relative h-2 rounded-full bg-ink-100" role="progressbar" aria-valuenow={Math.round(value)} aria-valuemax={target ? Math.round(target) : undefined}>
      <div className={cn('h-full rounded-full', color)} style={{ width: `${Math.min(100, (value / max) * 100)}%` }} />
      {target != null && <div className="absolute -top-1 h-4 w-0.5 rounded bg-ink-900" style={{ left: `${(target / max) * 100}%` }} title="Meta" />}
    </div>
  )
}

// ── Formulários ─────────────────────────────────────────────────────────────
/** Campos ocupam a linha toda, a menos que quem usa informe uma largura (w-*). */
const largura = (cls?: string) => (cls && /(^|\s)w-/.test(cls) ? '' : 'w-full')
const field = 'rounded-lg border border-ink-200 bg-white px-3 text-sm text-ink-900 placeholder:text-ink-400 hover:border-ink-300 focus:border-brand-600 focus:outline-none disabled:bg-ink-100 disabled:text-ink-500'

export function Input({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...rest} className={cn(field, largura(className), 'h-10', className)} />
}
export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...rest} className={cn(field, largura(className), 'h-10 pr-8', className)}>{children}</select>
}
export function Textarea({ className, ...rest }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...rest} className={cn(field, largura(className), 'min-h-20 py-2', className)} />
}
export function Field({ label, hint, children, className }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cn('block', className)}>
      <span className="mb-1 block text-[12px] font-medium text-ink-600">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-[12px] text-ink-500">{hint}</span>}
    </label>
  )
}

export function Segmented<T extends string>({ value, onChange, options, ariaLabel }: { value: T; onChange: (v: T) => void; options: Array<{ value: T; label: ReactNode }>; ariaLabel?: string }) {
  return (
    <div role="radiogroup" aria-label={ariaLabel} className="inline-flex rounded-lg bg-ink-100 p-0.5">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={cn('rounded-md px-3 py-1 text-[13px] font-medium transition-colors', value === o.value ? 'bg-white text-brand-700 shadow-sm' : 'text-ink-500 hover:text-ink-900')}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

// ── Estados ─────────────────────────────────────────────────────────────────
export function Spinner({ label = 'Carregando…' }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-16 text-sm text-ink-500" role="status">
      <Loader2 className="size-4 animate-spin" aria-hidden /> {label}
    </div>
  )
}

export function ErrorState({ error, retry }: { error: unknown; retry?: () => void }) {
  return (
    <div className="mx-auto max-w-md rounded-xl border border-danger-200 bg-danger-50 p-5 text-center" role="alert">
      <p className="font-medium text-danger-700">Não foi possível carregar</p>
      <p className="mt-1 text-[13px] text-ink-600">{error instanceof Error ? error.message : String(error)}</p>
      {retry && <Button className="mt-3" onClick={retry}>Tentar novamente</Button>}
    </div>
  )
}

export function Empty({ icon, title, children }: { icon?: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-1 px-6 py-14 text-center">
      {icon && <div className="mb-2 text-ink-400">{icon}</div>}
      <p className="font-medium text-ink-800">{title}</p>
      {children && <p className="max-w-sm text-[13px] text-ink-500">{children}</p>}
    </div>
  )
}

// ── Sobreposições ───────────────────────────────────────────────────────────
function useEscape(onClose: () => void) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onClose])
}

export function Drawer({ open, onClose, title, subtitle, children, width = 560 }: { open: boolean; onClose: () => void; title: ReactNode; subtitle?: ReactNode; children: ReactNode; width?: number }) {
  useEscape(onClose)
  if (!open) return null
  return (
    <div className="fixed inset-0 z-[60]">
      <div className="absolute inset-0 bg-brand-950/30" onClick={onClose} aria-hidden />
      <aside role="dialog" aria-modal="true" className="absolute inset-y-0 right-0 flex w-full flex-col bg-white shadow-2xl" style={{ maxWidth: width }}>
        <header className="flex items-start justify-between gap-3 border-b border-ink-100 px-5 py-4">
          <div className="min-w-0">
            <h2 className="truncate text-lg font-semibold">{title}</h2>
            {subtitle && <div className="mt-0.5 text-[13px] text-ink-500">{subtitle}</div>}
          </div>
          <button onClick={onClose} aria-label="Fechar" className="rounded-lg p-1.5 text-ink-500 hover:bg-ink-100"><X className="size-5" /></button>
        </header>
        <div className="scroll-thin min-h-0 flex-1 overflow-y-auto">{children}</div>
      </aside>
    </div>
  )
}

export function Modal({ open, onClose, title, children, footer, size = 'md' }: { open: boolean; onClose: () => void; title: string; children: ReactNode; footer?: ReactNode; size?: 'md' | 'lg' | 'xl' }) {
  useEscape(onClose)
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div className="absolute inset-0 bg-brand-950/30" onClick={onClose} aria-hidden />
      <div role="dialog" aria-modal="true" aria-label={title} className={cn('relative flex max-h-[90vh] w-full flex-col rounded-2xl bg-white shadow-2xl', size === 'xl' ? 'max-w-5xl' : size === 'lg' ? 'max-w-2xl' : 'max-w-md')}>
        <header className="flex items-center justify-between px-5 pt-4">
          <h2 className="text-base font-semibold">{title}</h2>
          <button onClick={onClose} aria-label="Fechar" className="rounded-lg p-1.5 text-ink-500 hover:bg-ink-100"><X className="size-5" /></button>
        </header>
        <div className="scroll-thin min-h-0 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <footer className="flex flex-wrap justify-end gap-2 border-t border-ink-100 px-5 py-3">{footer}</footer>}
      </div>
    </div>
  )
}

// ── Tabela ──────────────────────────────────────────────────────────────────
export const th = 'px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-wide text-ink-500'
export const td = 'px-3 py-2.5 align-middle'

// ── Menu de ações ───────────────────────────────────────────────────────────
/** Botão que abre uma lista de ações (agrupa botões secundários e deixa a tela limpa). */
export function MenuBotao({ rotulo, icone, itens, align = 'left' }: { rotulo: ReactNode; icone?: ReactNode; itens: Array<{ rotulo: ReactNode; onClick: () => void; descricao?: string; desabilitado?: boolean }>; align?: 'left' | 'right' }) {
  const [aberto, setAberto] = useState(false)
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!aberto) return
    const fora = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) setAberto(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setAberto(false) }
    document.addEventListener('mousedown', fora); document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('mousedown', fora); document.removeEventListener('keydown', esc) }
  }, [aberto])
  return (
    <div ref={ref} className="relative">
      <Button onClick={() => setAberto((a) => !a)} aria-haspopup="menu" aria-expanded={aberto}>{icone}{rotulo}<ChevronDown className="size-4 text-ink-400" aria-hidden /></Button>
      {aberto && (
        <div role="menu" className={cn('absolute z-30 mt-1 w-72 rounded-xl border border-ink-100 bg-white p-1 shadow-lg', align === 'right' ? 'right-0' : 'left-0')}>
          {itens.map((i, n) => (
            <button key={n} role="menuitem" type="button" disabled={i.desabilitado} title={i.descricao} onClick={() => { setAberto(false); i.onClick() }}
              className="block w-full rounded-lg px-3 py-2 text-left text-[13px] text-ink-800 hover:bg-brand-50 disabled:text-ink-400">
              {i.rotulo}{i.descricao && <span className="mt-0.5 block text-[12px] text-ink-500">{i.descricao}</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

// ── Seção recolhível ────────────────────────────────────────────────────────
/** Mostra só o título (e um resumo de uma linha) até a pessoa abrir; o conteúdo só é montado quando aberto. */
export function Recolhivel({ titulo, resumo, aberto: inicial = false, children, className }: { titulo: ReactNode; resumo?: ReactNode; aberto?: boolean; children: ReactNode; className?: string }) {
  const [aberto, setAberto] = useState(inicial)
  return (
    <div className={cn('rounded-xl border border-ink-100 bg-white', className)}>
      <button type="button" aria-expanded={aberto} onClick={() => setAberto((a) => !a)} className="flex w-full items-center gap-2 px-4 py-2.5 text-left">
        <ChevronDown className={cn('size-4 shrink-0 text-ink-400 transition-transform', !aberto && '-rotate-90')} aria-hidden />
        <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-500">{titulo}</span>
        {resumo && <span className="ml-1 min-w-0 truncate text-[12.5px] text-ink-500">{resumo}</span>}
      </button>
      {aberto && <div className="border-t border-ink-100 px-4 py-3">{children}</div>}
    </div>
  )
}

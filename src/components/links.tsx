import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ArrowUpRight } from 'lucide-react'
import { useClienteDrawer } from '@/features/cliente/ClienteDrawer'
import { cn } from '@/lib/format'

/** Link interno padrão (azul da marca, seta). Use com as rotas de `@/lib/rotas`. */
export function LinkInterno({ to, children, className, onClick, seta = true }: { to: string; children: ReactNode; className?: string; onClick?: () => void; seta?: boolean }) {
  return (
    <Link to={to} onClick={(e) => { e.stopPropagation(); onClick?.() }}
      className={cn('inline-flex items-center gap-0.5 text-[12px] font-medium text-brand-700 hover:underline', className)}>
      {children}{seta && <ArrowUpRight className="size-3" aria-hidden />}
    </Link>
  )
}

/** Nome/CNPJ que abre o painel do cliente (?cliente=CNPJ) em qualquer tela. */
export function ClienteLink({ cnpj, children, className }: { cnpj: string | null | undefined; children: ReactNode; className?: string }) {
  const { open } = useClienteDrawer()
  if (!cnpj) return <span className={className}>{children}</span>
  return (
    <button type="button" onClick={(e) => { e.stopPropagation(); open(cnpj) }}
      className={cn('text-left font-medium hover:text-brand-700 hover:underline', className)}>{children}</button>
  )
}

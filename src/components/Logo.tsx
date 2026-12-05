import { cn } from '@/lib/format'

/**
 * Símbolo do ProFin (versão demo): quadrado de cantos curvos com três barras de gráfico.
 */
export function PrometaSymbol({ size = 32, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 64 64" role="img" aria-label="ProFin" className={className}>
      <rect width="64" height="64" rx="16" fill="#043AD1" />
      <g fill="#fff">
        <rect x="15" y="34" width="8" height="15" rx="2.5" />
        <rect x="28" y="24" width="8" height="25" rx="2.5" />
        <rect x="41" y="15" width="8" height="34" rx="2.5" />
      </g>
    </svg>
  )
}

/** Assinatura do produto: símbolo Prometa + nome ProFin (o texto nunca aparece sem o símbolo). */
export function Logo({ size = 32, subtitle = false, className }: { size?: number; subtitle?: boolean; className?: string }) {
  return (
    <div className={cn('flex items-center gap-2.5', className)}>
      <PrometaSymbol size={size} />
      <div className="leading-none">
        <div className="font-display font-semibold tracking-tight text-brand-950" style={{ fontSize: size * 0.62 }}>
          ProFin
        </div>
        {subtitle && <div className="mt-1 text-[11px] text-ink-500">demo</div>}
      </div>
    </div>
  )
}

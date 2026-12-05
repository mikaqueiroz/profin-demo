import { createContext, useCallback, useContext, useState, type ReactNode } from 'react'
import { CheckCircle2, AlertCircle } from 'lucide-react'
import { cn } from '@/lib/format'

interface ToastItem { id: number; message: string; kind: 'ok' | 'error' }
const ToastContext = createContext<{ toast: (message: string, kind?: 'ok' | 'error') => void } | null>(null)

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([])
  const toast = useCallback((message: string, kind: 'ok' | 'error' = 'ok') => {
    const id = Date.now() + Math.random()
    setItems((s) => [...s, { id, message, kind }])
    setTimeout(() => setItems((s) => s.filter((t) => t.id !== id)), kind === 'error' ? 7000 : 3500)
  }, [])
  return (
    <ToastContext.Provider value={{ toast }}>
      {children}
      <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-80 flex-col gap-2" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={cn('pointer-events-auto flex items-start gap-2 rounded-xl border bg-white px-3.5 py-3 text-sm shadow-lg', t.kind === 'error' ? 'border-danger-200' : 'border-ink-100')}>
            {t.kind === 'error' ? <AlertCircle className="mt-0.5 size-4 shrink-0 text-danger-600" /> : <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-cyan-700" />}
            <span>{t.message}</span>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}

export function useToast() {
  const ctx = useContext(ToastContext)
  if (!ctx) throw new Error('useToast fora do ToastProvider')
  return ctx.toast
}

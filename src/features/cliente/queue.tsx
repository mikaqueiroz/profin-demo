import { createContext, useContext, useMemo, useState, type ReactNode } from 'react'

/** Fila de trabalho corrente (ordem do pipeline filtrado): permite "Próximo da fila" no painel do cliente. */
interface QueueValue { ids: string[]; label: string; setQueue: (ids: string[], label: string) => void }
const QueueContext = createContext<QueueValue>({ ids: [], label: '', setQueue: () => {} })

export function QueueProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ ids: string[]; label: string }>({ ids: [], label: '' })
  const value = useMemo<QueueValue>(() => ({
    ...state,
    setQueue: (ids, label) => setState((s) => (s.label === label && s.ids.length === ids.length && s.ids.every((x, i) => x === ids[i]) ? s : { ids, label })),
  }), [state])
  return <QueueContext.Provider value={value}>{children}</QueueContext.Provider>
}

export const useQueue = () => useContext(QueueContext)

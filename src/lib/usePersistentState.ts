import { useEffect, useState, type Dispatch, type SetStateAction } from 'react'

/** Como useState, mas guarda o valor no navegador: ao reabrir a página, ela volta como foi deixada (mês, aba, filtros). Sem armazenamento disponível, funciona como useState. */
export function usePersistentState<T>(chave: string, inicial: T, valido?: (v: unknown) => boolean): [T, Dispatch<SetStateAction<T>>] {
  const [valor, setValor] = useState<T>(() => {
    try {
      const s = localStorage.getItem(chave)
      if (s == null) return inicial
      const v = JSON.parse(s) as unknown
      return !valido || valido(v) ? (v as T) : inicial
    } catch { return inicial }
  })
  useEffect(() => {
    try { localStorage.setItem(chave, JSON.stringify(valor)) } catch { /* navegador sem armazenamento: segue sem salvar */ }
  }, [chave, valor])
  return [valor, setValor]
}

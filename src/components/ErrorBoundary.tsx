import { Component, type ErrorInfo, type ReactNode } from 'react'
import { AlertTriangle } from 'lucide-react'

/** Evita a tela branca: se uma tela quebrar ao desenhar, mostra o erro e deixa recarregar (o restante do sistema continua funcionando). */
export class ErrorBoundary extends Component<{ children: ReactNode }, { erro: Error | null }> {
  state = { erro: null as Error | null }
  static getDerivedStateFromError(erro: Error) { return { erro } }
  componentDidCatch(erro: Error, info: ErrorInfo) { console.error('Erro ao desenhar a tela', erro, info.componentStack) }
  render() {
    if (!this.state.erro) return this.props.children
    return (
      <div role="alert" className="mx-auto mt-10 max-w-xl rounded-xl border border-orange-200 bg-orange-50 p-5 text-[13px] text-ink-800">
        <div className="mb-2 flex items-center gap-2 font-medium"><AlertTriangle className="size-4 text-orange-700" aria-hidden />Esta tela não conseguiu carregar</div>
        <p className="mb-2">{this.state.erro.message}</p>
        <p className="mb-3 text-ink-600">Se acabou de atualizar o sistema, confira se o script SQL da versão foi rodado por completo no Supabase e recarregue a página.</p>
        <button type="button" className="rounded-lg border border-ink-200 bg-white px-3 py-1.5 font-medium hover:bg-ink-100" onClick={() => window.location.reload()}>Recarregar</button>
      </div>
    )
  }
}

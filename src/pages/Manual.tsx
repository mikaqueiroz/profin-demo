import { Fragment, useMemo, useState } from 'react'
import { Link, NavLink, useParams } from 'react-router-dom'
import { AlertTriangle, ArrowLeft, ArrowRight, BookOpen, ChevronDown, ExternalLink, Lightbulb, Printer, Search } from 'lucide-react'
import { buscar, porGrupo, porSlug, SECOES } from '@/features/manual/conteudo'
import type { Secao, Tarefa } from '@/features/manual/tipos'
import { Badge, Button, Card, Empty, Input, PageHeader } from '@/components/ui'
import { cn } from '@/lib/format'

/** Destaca em negrito o que está entre aspas (nomes de botões, abas e campos). */
function Texto({ children }: { children: string }) {
  return <>{children.split(/("[^"]+")/).map((p, i) => (p.startsWith('"') && p.endsWith('"') && p.length > 2 ? <b key={i} className="font-semibold text-ink-900">{p.slice(1, -1)}</b> : <Fragment key={i}>{p}</Fragment>))}</>
}

const urlImagem = (arquivo: string) => `${import.meta.env.BASE_URL}manual-img/${arquivo}`

function CartaoTarefa({ t, n, aberta, onAlterna }: { t: Tarefa; n: number; aberta: boolean; onAlterna: () => void }) {
  return (
    <Card className="overflow-hidden print:break-inside-avoid">
      <button type="button" onClick={onAlterna} aria-expanded={aberta} className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-ink-50 print:hover:bg-transparent">
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-brand-100 text-[13px] font-semibold text-brand-700">{n}</span>
        <span className="min-w-0 flex-1 text-[15px] font-semibold text-ink-900">{t.titulo}</span>
        <ChevronDown className={cn('size-4 shrink-0 text-ink-400 transition-transform print:hidden', aberta && 'rotate-180')} aria-hidden />
      </button>
      {aberta && (
        <div className="space-y-3 border-t border-ink-100 px-4 py-4 text-[14px] text-ink-700">
          <ol className="space-y-2">
            {t.passos.map((p, i) => (
              <li key={i} className="flex gap-3">
                <span className="mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border border-ink-200 text-[11px] font-semibold text-ink-500">{i + 1}</span>
                <span className="min-w-0 flex-1 leading-relaxed">
                  <Texto>{p}</Texto>
                  {(t.imagens ?? []).filter((m) => m.passo === i + 1).map((m) => (
                    <figure key={m.arquivo} className="mt-2">
                      <a href={urlImagem(m.arquivo)} target="_blank" rel="noreferrer" title="Abrir a imagem em tamanho real">
                        <img src={urlImagem(m.arquivo)} alt={m.legenda} loading="lazy" className="max-h-[420px] w-auto max-w-full rounded-lg border border-ink-200 shadow-sm print:max-h-72" />
                      </a>
                      <figcaption className="mt-1 text-[12px] text-ink-500">{m.legenda}</figcaption>
                    </figure>
                  ))}
                </span>
              </li>
            ))}
          </ol>
          {t.resultado && <p className="rounded-lg bg-teal-50 px-3 py-2 text-[13px] text-teal-800"><b>Resultado:</b> <Texto>{t.resultado}</Texto></p>}
          {t.atencao && <p className="flex gap-2 rounded-lg border border-orange-200 bg-orange-50 px-3 py-2 text-[13px] text-orange-800"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /><span><b>Atenção:</b> <Texto>{t.atencao}</Texto></span></p>}
          {t.verTambem && t.verTambem.length > 0 && (
            <p className="text-[13px] text-ink-500 print:hidden">Ver também:{' '}
              {t.verTambem.map((s, i) => { const x = porSlug(s); return x ? <Fragment key={s}>{i > 0 && ' · '}<Link to={`/manual/${s}`} className="font-medium text-brand-700 hover:underline">{x.titulo}</Link></Fragment> : null })}
            </p>
          )}
        </div>
      )}
    </Card>
  )
}

function DetalheSecao({ s }: { s: Secao }) {
  const [fechadas, setFechadas] = useState<Set<number>>(new Set())
  const todasAbertas = fechadas.size === 0
  const alterna = (i: number) => setFechadas((f) => { const x = new Set(f); if (x.has(i)) x.delete(i); else x.add(i); return x })
  const i = SECOES.findIndex((x) => x.slug === s.slug); const ant = SECOES[i - 1]; const prox = SECOES[i + 1]
  return (
    <article className="space-y-5">
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2"><Badge tone="brand">{s.grupo}</Badge></div>
        <h2 className="font-display text-[24px] font-semibold tracking-tight text-ink-900">{s.titulo}</h2>
        <p className="text-[15px] leading-relaxed text-ink-700">{s.paraQueServe}</p>
        <p className="text-[13px] text-ink-500"><b className="text-ink-700">Quem usa:</b> {s.quem}</p>
        {s.rota && <div className="print:hidden"><Link to={s.rota}><Button variant="primary" size="sm"><ExternalLink className="size-4" aria-hidden />Abrir esta tela</Button></Link></div>}
      </header>

      {s.antesDeComecar && s.antesDeComecar.length > 0 && (
        <section className="rounded-xl border border-brand-100 bg-brand-25 p-4">
          <h3 className="mb-2 text-[13px] font-semibold uppercase tracking-wide text-brand-700">Antes de começar</h3>
          <ul className="list-disc space-y-1 pl-5 text-[14px] text-ink-700">{s.antesDeComecar.map((a, k) => <li key={k}><Texto>{a}</Texto></li>)}</ul>
        </section>
      )}

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[13px] font-semibold uppercase tracking-wide text-ink-500">Passo a passo ({s.tarefas.length})</h3>
          <Button size="sm" variant="ghost" className="print:hidden" onClick={() => setFechadas(todasAbertas ? new Set(s.tarefas.map((_, k) => k)) : new Set())}>{todasAbertas ? 'Fechar todos' : 'Abrir todos'}</Button>
        </div>
        {s.tarefas.map((t, k) => <CartaoTarefa key={k} t={t} n={k + 1} aberta={!fechadas.has(k)} onAlterna={() => alterna(k)} />)}
      </section>

      {s.dicas && s.dicas.length > 0 && (
        <section className="rounded-xl border border-teal-200 bg-teal-50 p-4">
          <h3 className="mb-2 flex items-center gap-1.5 text-[13px] font-semibold uppercase tracking-wide text-teal-800"><Lightbulb className="size-4" aria-hidden />Dicas</h3>
          <ul className="list-disc space-y-1 pl-5 text-[14px] text-teal-900">{s.dicas.map((d, k) => <li key={k}><Texto>{d}</Texto></li>)}</ul>
        </section>
      )}
      {s.cuidados && s.cuidados.length > 0 && (
        <section className="rounded-xl border border-orange-200 bg-orange-50 p-4">
          <h3 className="mb-2 flex items-center gap-1.5 text-[13px] font-semibold uppercase tracking-wide text-orange-800"><AlertTriangle className="size-4" aria-hidden />Cuidados</h3>
          <ul className="list-disc space-y-1 pl-5 text-[14px] text-orange-900">{s.cuidados.map((d, k) => <li key={k}><Texto>{d}</Texto></li>)}</ul>
        </section>
      )}
      {s.glossario && s.glossario.length > 0 && (
        <section>
          <h3 className="mb-2 text-[13px] font-semibold uppercase tracking-wide text-ink-500">Termos desta tela</h3>
          <dl className="divide-y divide-ink-100 rounded-xl border border-ink-100 text-[14px]">
            {s.glossario.map(([termo, sig]) => <div key={termo} className="grid gap-1 px-4 py-2.5 sm:grid-cols-[200px_1fr]"><dt className="font-semibold text-ink-900">{termo}</dt><dd className="text-ink-700">{sig}</dd></div>)}
          </dl>
        </section>
      )}

      <nav aria-label="Navegar no manual" className="flex items-center justify-between gap-3 border-t border-ink-100 pt-4 print:hidden">
        {ant ? <Link to={`/manual/${ant.slug}`} className="inline-flex items-center gap-1.5 text-[13px] font-medium text-brand-700 hover:underline"><ArrowLeft className="size-4" aria-hidden />{ant.titulo}</Link> : <span />}
        {prox ? <Link to={`/manual/${prox.slug}`} className="inline-flex items-center gap-1.5 text-[13px] font-medium text-brand-700 hover:underline">{prox.titulo}<ArrowRight className="size-4" aria-hidden /></Link> : <span />}
      </nav>
    </article>
  )
}

function Visao() {
  return (
    <div className="space-y-6">
      <p className="text-[15px] leading-relaxed text-ink-700">Escolha uma tela no índice ou use a busca. Cada seção explica para que a tela serve e traz o passo a passo das tarefas do dia a dia, com os nomes dos botões como aparecem no sistema. Dentro de cada tela do ProFin, o link <b>"Como usar esta tela"</b> abre direto a seção dela.</p>
      {porGrupo().map((g) => (
        <section key={g.grupo}>
          <h3 className="mb-2 text-[13px] font-semibold uppercase tracking-wide text-ink-500">{g.grupo}</h3>
          <div className="grid gap-3 sm:grid-cols-2">
            {g.secoes.map((s) => (
              <Link key={s.slug} to={`/manual/${s.slug}`} className="rounded-xl border border-ink-100 p-4 transition-colors hover:border-brand-600 hover:bg-brand-25">
                <div className="font-semibold text-ink-900">{s.titulo}</div>
                <p className="mt-1 line-clamp-2 text-[13px] text-ink-600">{s.paraQueServe}</p>
                <div className="mt-2 text-[12px] text-ink-400">{s.tarefas.length} tarefa(s)</div>
              </Link>
            ))}
          </div>
        </section>
      ))}
    </div>
  )
}

/** Manual do ProFin: passo a passo de cada tela, dentro da plataforma. */
export default function Manual() {
  const { slug } = useParams()
  const [busca, setBusca] = useState('')
  const resultados = useMemo(() => (busca.trim().length >= 2 ? buscar(busca) : null), [busca])
  const secao = slug ? porSlug(slug) : undefined
  const indice = resultados ? porGrupo(resultados.map((r) => r.secao)) : porGrupo()

  return (
    <div>
      <PageHeader title="Manual do ProFin" subtitle="Passo a passo de cada tela."
        actions={<Button variant="secondary" size="sm" className="print:hidden" onClick={() => window.print()} title="Imprime a seção aberta ou salva em PDF"><Printer className="size-4" aria-hidden />Imprimir / PDF</Button>} />
      <div className="grid gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
        <aside className="space-y-3 print:hidden lg:sticky lg:top-6 lg:max-h-[calc(100vh-3rem)] lg:self-start lg:overflow-y-auto">
          <div className="relative"><Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-ink-400" aria-hidden /><Input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar no manual" aria-label="Buscar no manual" className="pl-8" /></div>
          <nav aria-label="Índice do manual" className="space-y-4">
            <NavLink to="/manual" end className={({ isActive }) => cn('flex items-center gap-2 rounded-lg px-3 py-1.5 text-[13.5px] font-medium', isActive ? 'bg-brand-100 text-brand-700' : 'text-ink-600 hover:bg-ink-100')}><BookOpen className="size-4" aria-hidden />Visão geral</NavLink>
            {indice.map((g) => (
              <div key={g.grupo}>
                <div className="mb-1 px-3 text-[11px] font-semibold uppercase tracking-wider text-ink-400">{g.grupo}</div>
                <ul className="space-y-0.5">
                  {g.secoes.map((s) => (
                    <li key={s.slug}><NavLink to={`/manual/${s.slug}`} className={({ isActive }) => cn('block rounded-lg px-3 py-1.5 text-[13.5px] font-medium', isActive ? 'bg-brand-100 text-brand-700' : 'text-ink-600 hover:bg-ink-100')}>{s.titulo}</NavLink></li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </aside>

        <div className="min-w-0">
          {resultados ? (
            <div className="space-y-3">
              <p className="text-[13px] text-ink-500">{resultados.length} seção(ões) com “{busca.trim()}”. <button type="button" className="font-medium text-brand-700 hover:underline" onClick={() => setBusca('')}>Limpar busca</button></p>
              {!resultados.length ? <Empty title="Nada encontrado">Tente outras palavras, como o nome de um botão ou de uma tela.</Empty> : resultados.map((r) => (
                <Link key={r.secao.slug} to={`/manual/${r.secao.slug}`} onClick={() => setBusca('')} className="block rounded-xl border border-ink-100 p-4 hover:border-brand-600 hover:bg-brand-25">
                  <div className="flex items-center gap-2"><span className="font-semibold text-ink-900">{r.secao.titulo}</span><Badge tone="neutral">{r.secao.grupo}</Badge></div>
                  <p className="mt-1 text-[13px] text-ink-600">{r.secao.paraQueServe}</p>
                  {r.tarefas.length > 0 && <ul className="mt-2 list-disc space-y-0.5 pl-5 text-[13px] text-ink-700">{r.tarefas.slice(0, 4).map((t) => <li key={t.titulo}>{t.titulo}</li>)}</ul>}
                </Link>
              ))}
            </div>
          ) : slug && !secao ? (
            <Empty title="Seção não encontrada">Escolha uma tela no índice. <Link to="/manual" className="font-medium text-brand-700 hover:underline">Voltar à visão geral</Link></Empty>
          ) : secao ? <DetalheSecao key={secao.slug} s={secao} /> : <Visao />}
        </div>
      </div>
    </div>
  )
}

import { useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Ban, CalendarCheck, CircleCheck, Mail, MessageCircle, MessageSquareText, Phone, PhoneOff, TriangleAlert, Users, Voicemail, Clock } from 'lucide-react'
import { registrarContato } from '@/data/api'
import type { Canal, Retorno, StatusTrabalho, TituloVencido } from '@/data/types'
import { Button, Field, Input, Select, Textarea } from '@/components/ui'
import { STATUS_LABEL } from '@/components/badges'
import { useToast } from '@/components/Toast'
import { CANAIS, MOTIVOS } from '@/lib/labels'
import { addDaysISO, brl, cn, dateBR, todayISO } from '@/lib/format'
import { rotuloNota, semNotaFiscal } from '@/lib/notaFiscal'

type Icone = typeof Phone

// ── Cada canal tem a sua cara: cor, ícone, o que perguntar e quais resultados fazem sentido ──────────
const CANAL: Record<string, { icone: Icone; dica: string; placeholder: string; botao: string; on: string; icon: string; barra: string }> = {
  ligacao: { icone: Phone, dica: 'Registre o que aconteceu na chamada.', placeholder: 'Com quem falou, o que ficou combinado…', botao: 'Registrar ligação', on: 'border-brand-600 bg-brand-50 text-brand-800 ring-2 ring-brand-100', icon: 'bg-brand-600 text-white', barra: 'border-l-brand-600' },
  whatsapp: { icone: MessageCircle, dica: 'Registre a conversa por mensagem.', placeholder: 'O que foi enviado e o que o cliente respondeu…', botao: 'Registrar WhatsApp', on: 'border-teal-600 bg-teal-50 text-teal-800 ring-2 ring-teal-100', icon: 'bg-teal-600 text-white', barra: 'border-l-teal-600' },
  email: { icone: Mail, dica: 'Registre o e-mail enviado ou recebido.', placeholder: 'Assunto, para quem foi e o que o cliente respondeu…', botao: 'Registrar e-mail', on: 'border-ink-700 bg-ink-100 text-ink-900 ring-2 ring-ink-200', icon: 'bg-ink-800 text-white', barra: 'border-l-ink-700' },
  reuniao: { icone: Users, dica: 'Registre a reunião (presencial ou por vídeo).', placeholder: 'Quem participou, o que foi decidido e os próximos passos…', botao: 'Registrar reunião', on: 'border-orange-400 bg-orange-50 text-orange-800 ring-2 ring-orange-100', icon: 'bg-orange-500 text-white', barra: 'border-l-orange-400' },
}
const RETORNOS_DO_CANAL: Record<string, Retorno[]> = {
  ligacao: ['atendeu', 'nao_atendeu', 'caixa_postal', 'promessa', 'contesta', 'recusou', 'pagou'],
  whatsapp: ['atendeu', 'sem_resposta', 'promessa', 'contesta', 'recusou', 'pagou'],
  email: ['atendeu', 'sem_resposta', 'promessa', 'contesta', 'recusou', 'pagou'],
  reuniao: ['atendeu', 'sem_resposta', 'promessa', 'contesta', 'recusou', 'pagou'],
}
const ROTULO_RESULTADO: Record<string, Partial<Record<Retorno, string>>> = {
  ligacao: { atendeu: 'Atendeu a ligação' },
  whatsapp: { atendeu: 'Respondeu', sem_resposta: 'Não respondeu' },
  email: { atendeu: 'Respondeu', sem_resposta: 'Sem resposta' },
  reuniao: { atendeu: 'Reunião realizada', sem_resposta: 'Não compareceu' },
}
// ── E cada resultado tem a sua: o que o cliente disse, em cores diferentes ────────────────────────────
const RESULTADO: Record<Retorno, { icone: Icone; rotulo: string; dica: string; on: string; icon: string }> = {
  atendeu: { icone: MessageSquareText, rotulo: 'Atendeu / respondeu', dica: 'Houve conversa', on: 'border-brand-600 bg-brand-50 text-brand-800', icon: 'text-brand-600' },
  promessa: { icone: CalendarCheck, rotulo: 'Promessa de pagamento', dica: 'Prometeu pagar numa data', on: 'border-brand-600 bg-brand-100 text-brand-800', icon: 'text-brand-700' },
  pagou: { icone: CircleCheck, rotulo: 'Informou que já pagou', dica: 'Conferir a baixa no Omie', on: 'border-teal-600 bg-teal-50 text-teal-800', icon: 'text-teal-600' },
  contesta: { icone: TriangleAlert, rotulo: 'Contesta o débito', dica: 'Discorda do valor ou da nota', on: 'border-orange-400 bg-orange-50 text-orange-800', icon: 'text-orange-500' },
  recusou: { icone: Ban, rotulo: 'Recusou pagar', dica: 'Disse que não vai pagar', on: 'border-danger-600 bg-danger-50 text-danger-700', icon: 'text-danger-600' },
  nao_atendeu: { icone: PhoneOff, rotulo: 'Não atendeu', dica: 'Ninguém atendeu', on: 'border-ink-500 bg-ink-100 text-ink-800', icon: 'text-ink-500' },
  caixa_postal: { icone: Voicemail, rotulo: 'Caixa postal', dica: 'Caiu na caixa postal', on: 'border-ink-500 bg-ink-100 text-ink-800', icon: 'text-ink-500' },
  sem_resposta: { icone: Clock, rotulo: 'Sem resposta', dica: 'Ainda sem retorno', on: 'border-ink-500 bg-ink-100 text-ink-800', icon: 'text-ink-500' },
}
const ANDAMENTOS = ['em_contato', 'promessa', 'negociacao', 'acordo'] as const

/** Sugere o próximo contato conforme o resultado — o analista só confirma ou ajusta. */
function sugerirRetorno(retorno: Retorno, promessaData: string): string {
  const hoje = todayISO()
  switch (retorno) {
    case 'nao_atendeu': case 'caixa_postal': case 'sem_resposta': return addDaysISO(hoje, 2)
    case 'atendeu': case 'contesta': return addDaysISO(hoje, 3)
    case 'recusou': return addDaysISO(hoje, 5)
    case 'pagou': return addDaysISO(hoje, 1)   // conferir a baixa no Omie
    case 'promessa': return promessaData ? addDaysISO(promessaData, 1) : addDaysISO(hoje, 3)
  }
}

type BasePromessa = 'original' | 'atualizado' | 'outro'
const arred = (n: number) => String(Math.round(n * 100) / 100)

/** Bloco numerado do formulário: separa visualmente cada etapa do registro. */
function Etapa({ n, titulo, children, destaque }: { n: number; titulo: string; children: React.ReactNode; destaque?: string }) {
  return (
    <section className={cn('rounded-xl border border-ink-100 bg-white p-3', destaque && cn('border-l-4', destaque))}>
      <h4 className="mb-2 flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wide text-ink-500">
        <span className="grid size-5 place-items-center rounded-full bg-ink-900 text-[11px] font-bold text-white" aria-hidden>{n}</span>{titulo}
      </h4>
      {children}
    </section>
  )
}

export function ContatoForm({ cnpj, vencidos, statusAtual, defaultRetorno = 'atendeu', onDone }: {
  cnpj: string
  /** Títulos vencidos do cliente: o contato é ligado aos que foram conversados. */
  vencidos: TituloVencido[]
  statusAtual: StatusTrabalho
  defaultRetorno?: Retorno
  onDone?: () => void
}) {
  const qc = useQueryClient()
  const toast = useToast()
  const [escolhidos, setEscolhidos] = useState<string[]>(() => vencidos.map((t) => t.id_omie))
  const sel = useMemo(() => vencidos.filter((t) => escolhidos.includes(t.id_omie)), [vencidos, escolhidos])
  // Valores da promessa: soma das notas escolhidas (sem encargos = original; com multa e juros = atualizado)
  const valorOriginal = sel.reduce((s, t) => s + t.valor_a_receber, 0)
  const valorAtualizado = sel.reduce((s, t) => s + t.total_atualizado, 0)
  const [canal, setCanal] = useState<Canal>('ligacao')
  const [retorno, setRetorno] = useState<Retorno>(defaultRetorno)
  const [motivo, setMotivo] = useState('')
  const [obs, setObs] = useState('')
  const [promessaData, setPromessaData] = useState(defaultRetorno === 'promessa' ? addDaysISO(todayISO(), 3) : '')
  const [promessaBase, setPromessaBase] = useState<BasePromessa>('atualizado')
  const [promessaValor, setPromessaValor] = useState(arred(valorAtualizado))
  const [proximo, setProximo] = useState(sugerirRetorno(defaultRetorno, ''))
  const [proximoEditado, setProximoEditado] = useState(false)
  const [status, setStatus] = useState<StatusTrabalho | 'auto'>('auto')
  const [erro, setErro] = useState('')
  // A promessa pede data tanto quando o RESULTADO é “Promessa de pagamento” quanto quando o ANDAMENTO é escolhido como promessa.
  const emPromessa = retorno === 'promessa' || status === 'promessa'
  const estilo = CANAL[canal] ?? CANAL.ligacao

  const mut = useMutation({
    mutationFn: () => registrarContato({
      cnpj, canal, retorno, motivo, observacao: obs, proximo_contato: proximo || null,
      promessa_data: emPromessa ? promessaData : null,
      promessa_valor: emPromessa ? Number(promessaValor.replace(',', '.')) || null : null,
      promessa_base: emPromessa ? promessaBase : null,
      status: status === 'auto' ? null : status,
      titulos: escolhidos.length === vencidos.length ? null : escolhidos,
    }),
    onSuccess: () => {
      void qc.invalidateQueries()
      toast('Contato registrado')
      onDone?.()
    },
    onError: (e) => toast(e instanceof Error ? e.message : 'Falha ao registrar o contato', 'error'),
  })

  const trocarBase = (b: BasePromessa) => {
    setPromessaBase(b)
    if (b === 'original') setPromessaValor(arred(valorOriginal))
    else if (b === 'atualizado') setPromessaValor(arred(valorAtualizado))
  }
  const alternar = (id: string) => {
    const novo = escolhidos.includes(id) ? escolhidos.filter((x) => x !== id) : [...escolhidos, id]
    setEscolhidos(novo)
    const s = vencidos.filter((t) => novo.includes(t.id_omie))
    if (promessaBase === 'original') setPromessaValor(arred(s.reduce((x, t) => x + t.valor_a_receber, 0)))
    else if (promessaBase === 'atualizado') setPromessaValor(arred(s.reduce((x, t) => x + t.total_atualizado, 0)))
  }

  const trocarRetorno = (r: Retorno) => {
    setRetorno(r)
    if (r === 'promessa' && !promessaData) setPromessaData(addDaysISO(todayISO(), 3))
    if (!proximoEditado) setProximo(sugerirRetorno(r, r === 'promessa' ? promessaData || addDaysISO(todayISO(), 3) : ''))
  }
  // trocar o canal ajusta os resultados possíveis (e-mail não “cai na caixa postal”, ligação não “fica sem resposta”)
  const trocarCanal = (c: Canal) => {
    setCanal(c)
    const validos = RETORNOS_DO_CANAL[c] ?? RETORNOS_DO_CANAL.ligacao
    if (!validos.includes(retorno)) trocarRetorno('atendeu')
  }
  const diasProximo = (d: number) => { setProximo(addDaysISO(todayISO(), d)); setProximoEditado(true) }

  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (vencidos.length > 0 && escolhidos.length === 0) { setErro('Marque ao menos uma nota conversada neste contato.'); return }
    if (emPromessa && !promessaData) { setErro('Informe a data prometida para o pagamento.'); return }
    setErro('')
    mut.mutate()
  }

  const resultados = RETORNOS_DO_CANAL[canal] ?? RETORNOS_DO_CANAL.ligacao
  let etapa = 0

  return (
    <form onSubmit={submit} className="space-y-3">
      <Etapa n={++etapa} titulo="Como foi o contato" destaque={estilo.barra}>
        <div role="radiogroup" aria-label="Canal" className="grid grid-cols-4 gap-2">
          {CANAIS.map((c) => {
            const e = CANAL[c.value]; const Icon = e.icone
            const on = canal === c.value
            return (
              <button key={c.value} type="button" role="radio" aria-checked={on} onClick={() => trocarCanal(c.value)}
                className={cn('flex flex-col items-center gap-1.5 rounded-xl border px-2 py-2.5 text-[12.5px] font-semibold transition-all active:scale-[0.98]',
                  on ? e.on : 'border-ink-200 bg-white text-ink-600 hover:border-ink-300 hover:bg-ink-50')}>
                <span className={cn('grid size-8 place-items-center rounded-full transition-colors', on ? e.icon : 'bg-ink-100 text-ink-500')}><Icon className="size-4" aria-hidden /></span>{c.label}
              </button>
            )
          })}
        </div>
        <p className="mt-2 text-[12px] text-ink-500">{estilo.dica}</p>
      </Etapa>

      {vencidos.length > 0 && (
        <Etapa n={++etapa} titulo="Notas conversadas neste contato">
          <ul className="space-y-1">
            {vencidos.map((t) => (
              <li key={t.id_omie}><label className={cn('flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[13px] transition-colors', escolhidos.includes(t.id_omie) ? 'border-brand-200 bg-brand-25' : 'border-ink-100 hover:bg-ink-50')}>
                <input type="checkbox" className="size-4 accent-brand-600" checked={escolhidos.includes(t.id_omie)} onChange={() => alternar(t.id_omie)} />
                <span className="font-medium">{semNotaFiscal(t.nota_fiscal) ? '' : 'NF '}{rotuloNota(t.nota_fiscal) ?? t.numero_documento ?? '—'}</span>
                <span className="text-ink-500">venc. {dateBR(t.vencimento)} · {t.dias_vencidos} dias</span>
                <span className="tabular ml-auto font-semibold">{brl(t.valor_a_receber)}</span>
              </label></li>
            ))}
          </ul>
          <p className="mt-1.5 text-[12px] text-ink-500">Quando todas as notas marcadas forem pagas, esta cobrança termina e, havendo nota nova vencida, a régua recomeça do zero para ela.</p>
        </Etapa>
      )}

      <Etapa n={++etapa} titulo="O que o cliente respondeu">
        <div role="radiogroup" aria-label="Resultado do contato" className="grid grid-cols-2 gap-2">
          {resultados.map((r) => {
            const e = RESULTADO[r]; const Icon = e.icone
            const on = retorno === r
            const rotulo = ROTULO_RESULTADO[canal]?.[r] ?? e.rotulo
            return (
              <button key={r} type="button" role="radio" aria-checked={on} onClick={() => trocarRetorno(r)}
                className={cn('flex items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition-all active:scale-[0.99]', on ? cn(e.on, 'ring-2 ring-offset-0 ring-ink-100') : 'border-ink-200 bg-white text-ink-700 hover:border-ink-300 hover:bg-ink-50')}>
                <Icon className={cn('size-5 shrink-0', on ? e.icon : 'text-ink-400')} aria-hidden />
                <span className="min-w-0"><span className="block text-[13px] font-semibold leading-tight">{rotulo}</span><span className={cn('block text-[11.5px] leading-tight', on ? 'opacity-80' : 'text-ink-500')}>{e.dica}</span></span>
              </button>
            )
          })}
        </div>
      </Etapa>

      {emPromessa && (
        <section className="rounded-xl border border-brand-200 border-l-4 border-l-brand-600 bg-brand-50 p-3">
          <h4 className="mb-2 flex items-center gap-2 text-[13px] font-semibold text-brand-800"><CalendarCheck className="size-4" aria-hidden />Promessa de pagamento</h4>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Pagará até (prazo de pagamento)" hint="Vira o SLA: o sistema compara com o dia em que o pagamento entrou.">
              <Input type="date" value={promessaData} min={todayISO()} onChange={(e) => { setPromessaData(e.target.value); if (!proximoEditado && e.target.value) setProximo(addDaysISO(e.target.value, 1)) }} required />
            </Field>
            <Field label="Valor da promessa" hint="Original = sem multa e juros; atualizado = com encargos.">
              <Select value={promessaBase} onChange={(e) => trocarBase(e.target.value as BasePromessa)} aria-label="Base do valor prometido">
                <option value="original">Valor original ({brl(valorOriginal)})</option>
                <option value="atualizado">Valor atualizado ({brl(valorAtualizado)})</option>
                <option value="outro">Outro valor</option>
              </Select>
            </Field>
            <Field label="Valor prometido (R$)" className="col-span-2">
              <Input inputMode="decimal" value={promessaValor} readOnly={promessaBase !== 'outro'} onChange={(e) => setPromessaValor(e.target.value)} />
            </Field>
          </div>
        </section>
      )}

      <Etapa n={++etapa} titulo="Por que atrasou">
        <div role="radiogroup" aria-label="Motivo do atraso" className="flex flex-wrap gap-1.5">
          {[{ v: '', r: 'Não informado' }, ...MOTIVOS.map((m) => ({ v: m, r: m }))].map((m) => (
            <button key={m.v || 'nenhum'} type="button" role="radio" aria-checked={motivo === m.v} onClick={() => setMotivo(m.v)}
              className={cn('rounded-full border px-3 py-1 text-[12.5px] font-medium transition-colors', motivo === m.v ? 'border-brand-600 bg-brand-600 text-white' : 'border-ink-200 bg-white text-ink-700 hover:border-brand-400 hover:bg-brand-25')}>{m.r}</button>
          ))}
        </div>
      </Etapa>

      <Etapa n={++etapa} titulo="O que fazer a seguir">
        <div className="space-y-3">
          <div>
            <div className="mb-1.5 flex flex-wrap items-center gap-1.5">
              <span className="mr-1 text-[12.5px] font-medium text-ink-700">Próximo contato</span>
              {[{ d: 1, r: 'Amanhã' }, { d: 3, r: '3 dias' }, { d: 7, r: '1 semana' }, { d: 15, r: '15 dias' }].map((x) => (
                <button key={x.d} type="button" onClick={() => diasProximo(x.d)} className={cn('rounded-full border px-2.5 py-0.5 text-[12px] font-medium transition-colors', proximo === addDaysISO(todayISO(), x.d) ? 'border-brand-600 bg-brand-100 text-brand-800' : 'border-ink-200 bg-white text-ink-600 hover:border-brand-400')}>{x.r}</button>
              ))}
            </div>
            <Input type="date" value={proximo} min={todayISO()} aria-label="Data do próximo contato" onChange={(e) => { setProximo(e.target.value); setProximoEditado(true) }} />
            <p className="mt-1 text-[12px] text-ink-500">Entra na fila “Hoje” nessa data.</p>
          </div>
          <div>
            <div className="mb-1.5 text-[12.5px] font-medium text-ink-700">Andamento do caso</div>
            <div role="radiogroup" aria-label="Andamento do caso" className="flex flex-wrap gap-1.5">
              {[{ v: 'auto' as const, r: `Automático (${retorno === 'promessa' ? STATUS_LABEL.promessa : ['negociacao', 'acordo'].includes(statusAtual) ? STATUS_LABEL[statusAtual] : STATUS_LABEL.em_contato})` }, ...ANDAMENTOS.map((s) => ({ v: s, r: STATUS_LABEL[s] }))].map((a) => (
                <button key={a.v} type="button" role="radio" aria-checked={status === a.v}
                  onClick={() => { setStatus(a.v); if (a.v === 'promessa' && !promessaData) { setPromessaData(addDaysISO(todayISO(), 3)); if (!proximoEditado) setProximo(addDaysISO(todayISO(), 4)) } }}
                  className={cn('rounded-lg border px-3 py-1.5 text-[12.5px] font-medium transition-colors', status === a.v ? 'border-brand-600 bg-brand-600 text-white' : 'border-ink-200 bg-white text-ink-700 hover:border-brand-400 hover:bg-brand-25')}>{a.r}</button>
              ))}
            </div>
          </div>
        </div>
      </Etapa>

      <Etapa n={++etapa} titulo="Observações">
        <Textarea value={obs} onChange={(e) => setObs(e.target.value)} placeholder={estilo.placeholder} aria-label="Observações" />
      </Etapa>

      {erro && <p className="rounded-lg bg-danger-50 px-3 py-2 text-[13px] text-danger-700" role="alert">{erro}</p>}
      <Button type="submit" variant="primary" loading={mut.isPending} className="w-full">{estilo.botao}</Button>
    </form>
  )
}

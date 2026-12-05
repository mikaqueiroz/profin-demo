import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, ChevronsUpDown, Search, ShieldCheck, Users } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { Button, Drawer, Field, Input, Select, Textarea } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { useFichaContrato } from '@/data/contratosCad'
import { valorMensalModulo } from './valorModulo'
import { contarReincidencias, registrarConcessao, simularAlcada, useClientesLista, useContratosLista, type BlocoConcessao } from '@/data/concessoes'
import { brl, cn, formatCnpj, todayISO } from '@/lib/format'
import { ALCADA_LABEL, BLOCO_TITULO, MOTIVOS_BLOCO } from './shared'
import { invalidarConcessao } from '@/data/invalidar'

const useAtraso = <T,>(valor: T, ms = 350): T => {
  const [v, setV] = useState(valor)
  useEffect(() => { const t = setTimeout(() => setV(valor), ms); return () => clearTimeout(t) }, [valor, ms])
  return v
}

const mesAtual = () => todayISO().slice(0, 7)

/** `inicial` abre o pedido já com o contrato, o percentual e o mês preenchidos (ex.: criar o desconto de um contrato que está com desconto sem concessão). */
export interface InicialConcessao { contrato: string; pct?: number | null; mes?: string; parcelas?: number }

export function ConcessaoForm({ open, onClose, onCriada, inicial }: { open: boolean; onClose: () => void; onCriada: (id: number) => void; inicial?: InicialConcessao }) {
  const { profile } = useAuth()
  const qc = useQueryClient()
  const toast = useToast()
  const clientes = useClientesLista()
  const contratos = useContratosLista()

  const [busca, setBusca] = useState('')
  const [lista, setLista] = useState(false)
  const [contrato, setContrato] = useState('')
  const [bloco, setBloco] = useState<BlocoConcessao | ''>('')
  const [motivo, setMotivo] = useState('')
  const [tipo, setTipo] = useState<'desconto' | 'isencao'>('desconto')
  const [pctTxt, setPctTxt] = useState('50')
  const [parcelas, setParcelas] = useState('3')
  const [mes, setMes] = useState(mesAtual())
  const [modulos, setModulos] = useState('')
  const [modulosSel, setModulosSel] = useState<Set<string>>(new Set())   // módulos (serviços ativos do contrato) que recebem o desconto
  const ficha = useFichaContrato(contrato || null)   // serviços do contrato escolhido (com unidades ou só no cadastro do contrato)
  const [preenchido, setPreenchido] = useState(false)
  const [valorTxt, setValorTxt] = useState('')
  const [valorManual, setValorManual] = useState(false)   // só quando o valor não dá para pegar do cálculo (serviço por placa sem unidades) ou quando se quer corrigir
  const [fidelidade, setFidelidade] = useState(false)
  const [fidMesesTxt, setFidMesesTxt] = useState('')
  const [cobertura, setCobertura] = useState(false)
  const [contexto, setContexto] = useState('')
  const [origem, setOrigem] = useState('CX')
  const [solicitante, setSolicitante] = useState('')

  useEffect(() => { if (open && profile && !solicitante) setSolicitante(profile.nome ?? profile.email) }, [open, profile, solicitante])
  const reset = () => {
    setBusca(''); setContrato(''); setBloco(''); setMotivo(''); setTipo('desconto'); setPctTxt('50'); setParcelas('3'); setMes(mesAtual())
    setModulos(''); setModulosSel(new Set()); setValorTxt(''); setValorManual(false); setFidelidade(false); setFidMesesTxt(''); setCobertura(false); setContexto(''); setOrigem('CX'); setSolicitante('')
  }

  // O contrato (importado do Omie) é a fonte: dele vêm o CNPJ, o nome e o MRR do cliente.
  const porCnpj = useMemo(() => new Map((clientes.data ?? []).map((c) => [c.cnpj, c])), [clientes.data])
  const linhas = useMemo(() => (contratos.data ?? []).map((k) => ({ ...k, cliente: porCnpj.get(k.cnpj) ?? null })), [contratos.data, porCnpj])
  const escolhido = useMemo(() => linhas.find((k) => k.numero === contrato) ?? null, [linhas, contrato])
  // serviços ativos do contrato escolhido (um por código): são os módulos que dá para marcar
  // valor = o calculado no mês ou, sem unidades ainda, o do cadastro (primeira faixa nos serviços por faixa); nulo quando depende da quantidade de placas
  const servicosAtivos = useMemo(() => {
    const m = new Map<string, { codigo: string; nome: string; valor: number | null }>()
    for (const s of ficha.data?.servicos ?? []) if (s.codigo_produto && !m.has(s.codigo_produto)) m.set(s.codigo_produto, { codigo: s.codigo_produto, nome: s.produto ?? '', valor: valorMensalModulo(s) })
    return [...m.values()].sort((a, b) => a.codigo.localeCompare(b.codigo))
  }, [ficha.data])
  useEffect(() => { setModulosSel(new Set()); setValorManual(false) }, [contrato])
  // O valor mensal original é pego sozinho do cálculo do ProFin: a soma dos módulos marcados ou, sem nenhum marcado, de todos os serviços do contrato
  // (valor calculado no mês ou, sem unidades ainda, o do cadastro: kit, valor fixo, primeira faixa). Fica null quando algum serviço depende da quantidade de placas e ainda não há unidades.
  const marcadosOuTodos = useMemo(() => { const m = servicosAtivos.filter((s) => modulosSel.has(s.codigo)); return m.length ? m : servicosAtivos }, [modulosSel, servicosAtivos])
  const valorAuto = useMemo(() => {
    if (!marcadosOuTodos.length || marcadosOuTodos.some((s) => s.valor == null)) return null
    return Math.round(marcadosOuTodos.reduce((t, s) => t + (s.valor ?? 0), 0) * 100) / 100
  }, [marcadosOuTodos])
  const semValorAuto = !!contrato && valorAuto == null && !ficha.isLoading
  useEffect(() => { if (!valorManual && valorAuto != null) setValorTxt(String(valorAuto)) }, [valorAuto, valorManual])
  // abre já com os dados do contrato (quando vem de “Criar desconto”)
  useEffect(() => {
    if (!open) { setPreenchido(false); return }
    if (!inicial || preenchido || !contratos.data) return
    const k = contratos.data.find((x) => x.numero === inicial.contrato)
    if (!k) return
    setContrato(k.numero); setBusca(k.numero); setValorTxt(String(k.valor_mensal))
    if (inicial.pct) setPctTxt(String(Math.round(inicial.pct * 1000) / 10).replace('.', ','))
    if (inicial.mes) setMes(inicial.mes.slice(0, 7))
    if (inicial.parcelas) setParcelas(String(inicial.parcelas))
    setPreenchido(true)
  }, [open, inicial, preenchido, contratos.data])
  const textoModulos = servicosAtivos.length ? servicosAtivos.filter((s) => modulosSel.has(s.codigo)).map((s) => `${s.codigo} · ${s.nome}`.trim()).join(' + ') : modulos
  const cliente = escolhido?.cliente ?? null
  const cnpj = escolhido?.cnpj ?? ''
  const sugestoes = useMemo(() => {
    const q = busca.trim().toLowerCase()
    if (q.length < 2) return []
    const ordem = (k: (typeof linhas)[number]) => (k.situacao === 'Ativo' ? 0 : 1)
    return linhas
      .filter((k) => k.numero.toLowerCase().includes(q) || (k.cliente?.nome.toLowerCase().includes(q) ?? false) || (k.cliente?.razao_social.toLowerCase().includes(q) ?? false))
      .sort((a, b) => ordem(a) - ordem(b))
      .slice(0, 8)
  }, [linhas, busca])

  const pct = tipo === 'isencao' ? 1 : Number(pctTxt.replace(',', '.')) / 100
  const nParcelas = Number(parcelas)
  const valor = Number(valorTxt.replace(',', '.'))
  const fidMeses = fidelidade ? Number(fidMesesTxt) || null : null
  const mesInicio = `${mes}-01`
  const pctOk = pct > 0 && pct <= 1
  const prontoSimular = !!cliente && !!cnpj && !!bloco && pctOk && Number.isInteger(nParcelas) && nParcelas >= 1 && /^\d{4}-\d{2}$/.test(mes)

  const simulacao = useQuery({
    queryKey: ['simular-alcada', cnpj, bloco, pct, nParcelas, fidMeses, mesInicio],
    enabled: prontoSimular,
    queryFn: async () => {
      const reincidencias = await contarReincidencias(cnpj, mesInicio)
      const alcada = await simularAlcada({ bloco, mrr: cliente!.mrr, pct, parcelas: nParcelas, fidelidadeMeses: fidMeses, reincidencias })
      return { ...alcada, reincidencias }
    },
    staleTime: 10_000,
  })
  const sim = useAtraso(simulacao.data)
  const alcada = sim?.alcada
  const atual = simulacao.data
  const fidMin = atual?.fidelidade_minima ?? null

  // Bloco B: ao marcar a fidelidade, já sugere o mínimo calculado pelo banco
  useEffect(() => { if (fidelidade && !fidMesesTxt && fidMin) setFidMesesTxt(String(fidMin)) }, [fidelidade, fidMesesTxt, fidMin])

  const dentroDoCx = atual?.alcada === 'cx'
  const precisaContexto = !!atual && atual.alcada !== 'cx'
  const erros: string[] = []
  if (!escolhido) erros.push('Escolha o contrato')
  if (!bloco) erros.push('Escolha o bloco')
  if (!(valor > 0)) erros.push('Informe o valor mensal original')
  if (!pctOk) erros.push('Informe o desconto (1% a 100%)')
  if (bloco === 'C' && origem !== 'Comercial') erros.push('Bloco C exige a origem da solicitação Comercial')
  if (bloco === 'A' && dentroDoCx && !cobertura) erros.push('Confirme a contrapartida de cobertura (Bloco A)')
  if (precisaContexto && contexto.trim().length < 10) erros.push('Descreva o contexto da situação')
  if (fidelidade && !fidMeses) erros.push('Informe os meses de fidelidade')

  const mut = useMutation({
    mutationFn: () => registrarConcessao({
      contrato, bloco: bloco as BlocoConcessao, motivo, origem, solicitante, pct, parcelas: nParcelas, mesInicio,
      modulos: textoModulos, valorOriginal: valor, fidelidade, fidelidadeMeses: fidMeses, cobertura, contexto,
    }),
    onSuccess: async (id) => {
      await invalidarConcessao(qc)
      toast(dentroDoCx ? 'Concessão registrada e aprovada na alçada do CX' : 'Pedido registrado: aguardando análise do Financeiro')
      reset(); onCriada(id)
    },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível registrar', 'error'),
  })

  const tomAlcada = alcada === 'cx' ? 'border-cyan-200 bg-cyan-50 text-cyan-900' : alcada === 'financeiro' ? 'border-orange-200 bg-orange-50 text-orange-900' : 'border-danger-200 bg-danger-50 text-danger-700'

  return (
    <Drawer open={open} onClose={onClose} width={640} title="Nova concessão de desconto / isenção"
      subtitle="O enquadramento mostra na hora quem pode aprovar e o que falta formalizar.">
      <div className="space-y-5 px-5 py-4">
        {/* Contrato (cliente, CNPJ e MRR vêm dele) */}
        <div className="relative">
          <Field label="Contrato" hint="Busque pelo código do contrato ou pelo nome do cliente. Só aparecem contratos importados do Omie.">
            {escolhido ? (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-ink-200 bg-ink-50 px-3 py-2">
                <div className="min-w-0">
                  <div className="tabular font-medium">{escolhido.numero} <span className="font-normal text-ink-500">· {escolhido.situacao}</span></div>
                  <div className="truncate">{cliente?.nome ?? 'Cliente não encontrado'}</div>
                  <div className="tabular text-[12px] text-ink-500">{formatCnpj(escolhido.cnpj)}{cliente ? ` · ${cliente.carteira} · MRR do cliente ${brl(cliente.mrr)}` : ''}</div>
                </div>
                <Button size="sm" variant="ghost" onClick={() => { setContrato(''); setBusca(''); setValorTxt('') }}><ChevronsUpDown className="size-4" aria-hidden />Trocar</Button>
              </div>
            ) : (
              <div className="relative">
                <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-ink-400" aria-hidden />
                <Input value={busca} onChange={(e) => { setBusca(e.target.value); setLista(true) }} onFocus={() => setLista(true)} placeholder="Ex.: 2024/00171 ou nome do cliente" className="pl-8" aria-label="Buscar contrato" autoComplete="off" />
              </div>
            )}
          </Field>
          {!escolhido && lista && busca.trim().length >= 2 && (
            <ul className="absolute z-10 mt-1 max-h-72 w-full overflow-auto rounded-lg border border-ink-100 bg-white shadow-lg" role="listbox">
              {sugestoes.length === 0 && <li className="px-3 py-3 text-[13px] text-ink-500">Nenhum contrato importado encontrado. Importe os Contratos e Serviços do Omie.</li>}
              {sugestoes.map((k) => (
                <li key={k.numero}>
                  <button type="button" role="option" aria-selected={false} className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-brand-50"
                    onClick={() => { setContrato(k.numero); setValorTxt(String(k.valor_mensal)); setLista(false) }}>
                    <span className="min-w-0"><span className="tabular font-medium">{k.numero}</span> <span className="text-ink-600">· {k.cliente?.nome ?? '—'}</span></span>
                    <span className="tabular shrink-0 text-[12px] text-ink-500">{k.situacao} · {brl(k.valor_mensal)}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {escolhido && (
          <Field label="Valor mensal original" hint={semValorAuto
            ? 'Não deu para pegar sozinho: há serviço por placa sem unidades ainda, que depende da quantidade de placas. Informe o valor.'
            : valorManual ? 'Valor informado por você. Clique em "Usar o valor do cálculo" para voltar ao automático.'
            : 'Pego automaticamente do cálculo do ProFin: a soma dos módulos marcados ou, sem nenhum marcado, de todos os serviços do contrato (valor calculado no mês ou, sem unidades ainda, o do cadastro).'}>
            <div className="flex flex-wrap items-center gap-2">
              <Input inputMode="decimal" value={valorTxt} onChange={(e) => setValorTxt(e.target.value)} placeholder="0,00" className="sm:w-56" readOnly={!valorManual && !semValorAuto} aria-readonly={!valorManual && !semValorAuto} />
              {!semValorAuto && !valorManual && <Button size="sm" variant="ghost" onClick={() => setValorManual(true)}>Corrigir manualmente</Button>}
              {valorManual && valorAuto != null && <Button size="sm" variant="ghost" onClick={() => { setValorManual(false); setValorTxt(String(valorAuto)) }}>Usar o valor do cálculo</Button>}
            </div>
          </Field>
        )}

        {/* Bloco */}
        <fieldset>
          <legend className="mb-1.5 text-[13px] font-medium">Por que o cliente pediu?</legend>
          <div className="grid gap-2 sm:grid-cols-3">
            {(['A', 'B', 'C'] as const).map((b) => (
              <label key={b} className={cn('cursor-pointer rounded-xl border p-3 text-[13px] leading-snug transition-colors', bloco === b ? 'border-brand-600 bg-brand-50' : 'border-ink-200 hover:bg-ink-50')}>
                <input type="radio" name="bloco" className="sr-only" checked={bloco === b} onChange={() => { setBloco(b); setMotivo(b === 'C' ? MOTIVOS_BLOCO.C[0] : ''); setFidelidade(false); setFidMesesTxt(''); setCobertura(false); if (b === 'C') setOrigem('Comercial') }} />
                <span className="font-display font-medium">{`Bloco ${b} · ${BLOCO_TITULO[b]}`}</span>
                <span className="mt-1 block text-ink-600">{b === 'A' ? 'Não adotou o produto ou não percebeu retorno. O problema é engajamento: isenta-se sem fidelidade, com acompanhamento ativo.' : b === 'B' ? 'Reconhece o valor, mas considera cancelar por dificuldade financeira, custo ou concorrente mais barato. A contrapartida é fidelidade.' : 'Desconto negociado pelo Comercial na venda de um novo contrato. A origem da solicitação fica travada em Comercial e o Financeiro aprova antes de qualquer proposta.'}</span>
              </label>
            ))}
          </div>
        </fieldset>

        {bloco && (
          <Field label="Motivo">
            <Select value={motivo} onChange={(e) => setMotivo(e.target.value)}>
              <option value="">Selecione…</option>{MOTIVOS_BLOCO[bloco].map((m) => <option key={m}>{m}</option>)}
            </Select>
          </Field>
        )}

        {/* Condição */}
        <div className="grid gap-3 sm:grid-cols-[1.1fr_0.9fr_0.7fr_1.5fr]">
          <Field label="Tipo" >
            <Select value={tipo} onChange={(e) => setTipo(e.target.value as 'desconto' | 'isencao')}>
              <option value="desconto">Desconto</option><option value="isencao">Isenção total</option>
            </Select>
          </Field>
          <Field label="% de desconto" >
            <Input inputMode="decimal" value={tipo === 'isencao' ? '100' : pctTxt} disabled={tipo === 'isencao'} onChange={(e) => setPctTxt(e.target.value)} aria-label="Percentual de desconto" />
          </Field>
          <Field label="Meses" >
            <Input type="number" min={1} max={36} value={parcelas} onChange={(e) => setParcelas(e.target.value)} />
          </Field>
          <Field label="Início" >
            <Input type="month" value={mes} onChange={(e) => setMes(e.target.value)} />
          </Field>
        </div>
        <Field label="Módulo(s)" hint="Quais módulos recebem o desconto: marque os serviços ativos do contrato (um, vários ou todos)">
          {!contrato ? <p className="rounded-lg border border-dashed border-ink-200 p-3 text-[13px] text-ink-500">Escolha o contrato para ver os módulos ativos dele.</p>
            : !servicosAtivos.length ? <Input value={modulos} onChange={(e) => setModulos(e.target.value)} placeholder="Este contrato não tem serviços ativos no cadastro: descreva os módulos (ex.: Pneus + Kit de Aferição)" />
            : (
              <div className="rounded-lg border border-ink-200">
                <div className="flex items-center gap-2 border-b border-ink-100 px-3 py-1.5 text-[12px]">
                  <button type="button" className="font-medium text-brand-700 hover:underline" onClick={() => setModulosSel(new Set(servicosAtivos.map((s) => s.codigo)))}>Todos</button>
                  <button type="button" className="text-ink-500 hover:underline" onClick={() => setModulosSel(new Set())}>Nenhum</button>
                  <span className="ml-auto text-ink-500">{modulosSel.size} de {servicosAtivos.length} marcado(s)</span>
                </div>
                <ul className="max-h-44 divide-y divide-ink-100 overflow-auto">
                  {servicosAtivos.map((s) => (
                    <li key={s.codigo}><label className="flex cursor-pointer items-center gap-2 px-3 py-1.5 text-[13px] hover:bg-brand-25"><input type="checkbox" className="size-4 accent-brand-600" checked={modulosSel.has(s.codigo)} onChange={() => setModulosSel((x) => { const n = new Set(x); if (n.has(s.codigo)) n.delete(s.codigo); else n.add(s.codigo); return n })} /><b>{s.codigo}</b><span className="text-ink-600">{s.nome}</span><span className="tabular ml-auto text-[12px] text-ink-500">{s.valor == null ? 'por placa: informe' : brl(s.valor)}</span></label></li>
                  ))}
                </ul>
              </div>
            )}
        </Field>

        {(bloco === 'A' || bloco === 'B') && (
          <div className="space-y-2 rounded-xl border border-ink-100 p-3">
            <label className="flex items-start gap-2 text-[13px]">
              <input type="checkbox" className="mt-0.5 size-4 accent-brand-600" checked={fidelidade} onChange={(e) => { setFidelidade(e.target.checked); if (!e.target.checked) setFidMesesTxt('') }} />
              <span><b>Com fidelidade contratual</b>{bloco === 'B' ? ' — contrapartida do Bloco B, formalizada por aditivo' : ' — opcional no Bloco A (sem fidelidade neste primeiro momento)'}</span>
            </label>
            {fidelidade && (
              <div className="flex items-center gap-2 pl-6 text-[13px]">
                <Input type="number" min={1} max={60} value={fidMesesTxt} onChange={(e) => setFidMesesTxt(e.target.value)} className="w-20" aria-label="Meses de fidelidade" /> meses
                {fidMin != null && <span className="text-ink-500">(mínimo para o CX aprovar: {fidMin})</span>}
              </div>
            )}
            {bloco === 'A' && (
              <label className="flex items-start gap-2 text-[13px]">
                <input type="checkbox" className="mt-0.5 size-4 accent-brand-600" checked={cobertura} onChange={(e) => setCobertura(e.target.checked)} />
                <span><b>Reuniões de cobertura combinadas</b> com CX e/ou implantação durante o período (contrapartida obrigatória) e nova avaliação ao final.</span>
              </label>
            )}
          </div>
        )}

        {/* Enquadramento ao vivo */}
        <div aria-live="polite">
          {!prontoSimular && <p className="rounded-xl border border-dashed border-ink-200 px-3 py-3 text-[13px] text-ink-500">Escolha o cliente, o bloco e as condições para ver o enquadramento.</p>}
          {prontoSimular && alcada && sim && (
            <div className={cn('rounded-xl border px-4 py-3 text-[13px]', tomAlcada)}>
              <div className="flex items-center gap-2 font-display text-[15px] font-medium">
                {alcada === 'cx' ? <ShieldCheck className="size-5" aria-hidden /> : alcada === 'financeiro' ? <AlertTriangle className="size-5" aria-hidden /> : <Users className="size-5" aria-hidden />}
                {ALCADA_LABEL[alcada]}
              </div>
              <ul className="mt-1.5 list-disc space-y-0.5 pl-5">{sim.motivos.map((m) => <li key={m}>{m}</li>)}</ul>
              <p className="mt-2 font-medium">
                {alcada === 'cx' ? (bloco === 'B' ? 'Fica aprovada ao registrar. Alinhe com o cliente e formalize o aditivo com fidelidade; o Financeiro registra no contrato e finaliza.' : 'Fica aprovada ao registrar. Alinhe com o cliente; o Financeiro registra no contrato e finaliza.')
                  : alcada === 'financeiro' ? 'Não faça proposta ao cliente antes: o pedido fica aguardando o login do Financeiro.' : 'Fica aguardando o Financeiro e, depois, a Diretoria, cada um pelo próprio login. Não faça proposta ao cliente antes.'}
              </p>
              {valor > 0 && pctOk && <p className="tabular mt-1 opacity-80">Prometa deixa de receber {brl(valor * pct)} por mês · {brl(valor * pct * nParcelas)} no total.</p>}
            </div>
          )}
        </div>

        {precisaContexto && (
          <Field label="Contexto da situação" hint="Obrigatório: o Financeiro precisa entender o caso para analisar.">
            <Textarea value={contexto} onChange={(e) => setContexto(e.target.value)} placeholder="Ex.: cliente com 12 veículos, perdeu contrato grande e pediu pausa; concorrente oferece 20% abaixo." />
          </Field>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Origem da solicitação">
            <Select value={origem} onChange={(e) => setOrigem(e.target.value)} disabled={bloco === 'C'}><option>CX</option><option>Comercial</option><option>Marketing</option></Select>
            {bloco === 'C' && <p className="mt-1 text-[12px] text-ink-500">Novo contrato (Bloco C) só vale com a origem Comercial.</p>}
          </Field>
          <Field label="Solicitante"><Input value={solicitante} onChange={(e) => setSolicitante(e.target.value)} /></Field>
        </div>
      </div>

      <footer className="sticky bottom-0 flex items-center justify-between gap-3 border-t border-ink-100 bg-white px-5 py-3">
        <p className="text-[12px] text-danger-700">{erros[0] ?? (atual ? '' : '')}</p>
        <div className="flex gap-2">
          <Button onClick={onClose}>Cancelar</Button>
          <Button variant="primary" loading={mut.isPending} disabled={erros.length > 0 || !atual} onClick={() => mut.mutate()}>
            <CheckCircle2 className="size-4" aria-hidden />{dentroDoCx ? 'Registrar e aprovar' : 'Registrar pedido'}
          </Button>
        </div>
      </footer>
    </Drawer>
  )
}

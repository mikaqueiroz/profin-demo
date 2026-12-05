import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ArrowLeft, ArrowRight, CheckCircle2, ExternalLink, Plus, SkipForward } from 'lucide-react'
import { atualizarContrato, preencherProjetosPelaPlanilha, resolverValidar, revisarApontamentoContrato, salvarServicoContrato, useFichaContrato, useProjetosDaPlanilha, useServicosACompletar, type ContratoLinha, type FichaContrato, type ServicoACompletar, type ServicoFicha } from '@/data/contratosCad'
import { atualizarServicoContrato, recalcular } from '@/data/faturamentoCalc'
import { dispensarCadastroEmpresa, dispensarEmpresasSemContrato, MOTIVOS_DISPENSA, retomarCadastroEmpresa, salvarEmpresa, useEmpresa, usePendenciasEmpresas, type Empresa, type PendenciaEmpresa } from '@/data/empresas'
import { invalidarContrato } from '@/data/invalidar'
import { TIPOS_PROJETO } from '@/data/faturamentoCalc'
import { INDICES_APLICAVEIS } from '@/data/types'
import { UFS } from '@/features/empresa/EmpresaCadastro'
import { erroServico, formDoServico, payloadServico, ServicoContratoForm, servicoVazio, type ServicoForm } from '@/features/contratos/ServicoContratoForm'
import { formataDocumento } from '@/lib/omieClientesXlsx'
import { Badge, Button, Field, Input, Modal, Recolhivel, Segmented, Select, Spinner } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { brl, cn, dateBR, int, todayISO } from '@/lib/format'
import { VincularUnidadesContrato } from '@/features/contratos/VincularUnidadesContrato'
import { confirmar } from '@/components/Dialogo'

type Fila = 'empresas' | 'renovacao' | 'projeto' | 'vigencia' | 'servico' | 'servicos' | 'unidade'
type FilaContrato = Exclude<Fila, 'empresas' | 'servicos'>
const ORDEM_FILAS: Fila[] = ['empresas', 'renovacao', 'projeto', 'vigencia', 'servico', 'servicos', 'unidade']
const ROTULO: Record<Fila, string> = { empresas: 'Dados das empresas', renovacao: 'Renovação incompleta', projeto: 'Sem projeto no Omie', vigencia: 'Vigência vencida', servico: 'Sem serviço', servicos: 'Serviços a completar', unidade: 'Sem unidade' }
const SINAL: Record<FilaContrato, string> = { renovacao: 'sem_renovacao', projeto: 'sem_projeto', vigencia: 'vigencia_vencida', servico: 'sem_servico', unidade: 'sem_unidade' }
const MOTIVOS_UNIDADE = ['Serviço sem placa ou unidade', 'Aguardando o consolidado do Opslog', 'Uso interno', 'Outro'] as const

/** Filas de pendências: cada item é um cartão com só o que falta; “Salvar e próxima” grava e passa para o seguinte, “Pular” deixa para depois. */
export function useFilasPendencias(contratos: ContratoLinha[]) {
  const pend = usePendenciasEmpresas()
  const completar = useServicosACompletar()
  return useMemo(() => {
    const ativos = contratos.filter((c) => c.situacao === 'Ativo')
    const por = (f: FilaContrato) => ativos.filter((c) => (c.sinais as string[]).includes(SINAL[f])).map((c) => c.numero)
    const filas: Record<Fila, string[]> = {
      empresas: (pend.data ?? []).filter((p) => (p.faltando.length || p.longos.length) && !p.dispensada).map((p) => p.cnpj),
      renovacao: por('renovacao'), projeto: por('projeto'), vigencia: por('vigencia'), servico: por('servico'),
      servicos: (completar.data ?? []).map((s) => `${s.contrato}|${s.codigo_produto}`),
      unidade: por('unidade'),
    }
    const servicosInfo = new Map<string, ServicoACompletar>((completar.data ?? []).map((s) => [`${s.contrato}|${s.codigo_produto}`, s]))
    const semContrato = (pend.data ?? []).filter((p) => (p.faltando.length || p.longos.length) && !p.dispensada && p.contratos === 0).length
    const dispensadas = (pend.data ?? []).filter((p) => p.dispensada)
    return { filas, total: Object.values(filas).reduce((s, l) => s + l.length, 0), carregando: pend.isLoading || completar.isLoading, semContrato, dispensadas, servicosInfo }
  }, [contratos, pend.data, pend.isLoading, completar.data, completar.isLoading])
}

/** Agrupa o texto do problema de um serviço em poucos tipos, para contar e filtrar a fila “Serviços a completar”. */
export const TIPO_PROBLEMA_SERVICO = (p: string): string =>
  /Primeiro faturamento/i.test(p) ? 'Primeiro faturamento' : /Faixa 1/i.test(p) ? 'Faixa 1' : /Valor fixo/i.test(p) ? 'Valor fixo' : /Valor por placa/i.test(p) ? 'Valor por placa'
    : /kit/i.test(p) ? 'Kit' : /Modo de cobrança/i.test(p) ? 'Modo de cobrança' : 'Outro (conferir)'

export function ResolverPendenciasModal({ contratos, onAbrirContrato, onClose }: { contratos: ContratoLinha[]; onAbrirContrato: (numero: string) => void; onClose: () => void }) {
  const { filas, carregando, semContrato, dispensadas, servicosInfo } = useFilasPendencias(contratos)
  const qc = useQueryClient(); const toast = useToast()
  const [fila, setFila] = useState<Fila | null>(null)
  const [tipoServico, setTipoServico] = useState('')
  // contagem por tipo de problema (um serviço com dois problemas entra nos dois tipos)
  const tiposServico = useMemo(() => {
    const m = new Map<string, number>()
    for (const k of filas.servicos) for (const tipo of new Set((servicosInfo.get(k)?.problemas ?? []).map(TIPO_PROBLEMA_SERVICO))) m.set(tipo, (m.get(tipo) ?? 0) + 1)
    return [...m.entries()].sort((a, b) => b[1] - a[1])
  }, [filas.servicos, servicosInfo])
  const chavesServicos = useMemo(() => (tipoServico ? filas.servicos.filter((k) => (servicosInfo.get(k)?.problemas ?? []).some((p) => TIPO_PROBLEMA_SERVICO(p) === tipoServico)) : filas.servicos), [filas.servicos, servicosInfo, tipoServico])
  const projetosLote = useMutation({
    mutationFn: () => preencherProjetosPelaPlanilha(),
    onSuccess: async (r) => { await invalidarContrato(qc); toast(`${r.aplicados} contrato(s) com o projeto preenchido pela planilha${r.ambiguos.length ? ` · ${r.ambiguos.length} com mais de um projeto (escolha à mão)` : ''}${r.sem_item_na_planilha ? ` · ${r.sem_item_na_planilha} sem itens na planilha` : ''}`) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível preencher', 'error'),
  })
  const emLote = useMutation({
    mutationFn: () => dispensarEmpresasSemContrato(),
    onSuccess: async (n) => { await qc.invalidateQueries({ queryKey: ['empresa'] }); toast(`${n} empresa(s) sem contrato dispensada(s)`) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível dispensar', 'error'),
  })
  const escolhida: Fila = fila ?? ORDEM_FILAS.find((f) => filas[f].length > 0) ?? 'empresas'
  return (
    <Modal open onClose={onClose} size="xl" title="Resolver pendências">
      <div className="space-y-4 text-[13px]">
        <div className="flex flex-wrap items-center gap-2">
          <Segmented<Fila> ariaLabel="Fila de pendências" value={escolhida} onChange={setFila}
            options={ORDEM_FILAS.map((f) => ({ value: f, label: `${ROTULO[f]} (${int(filas[f].length)})` }))} />
        </div>
        {escolhida === 'servicos' && tiposServico.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-ink-100 bg-ink-50/60 px-3 py-2" role="group" aria-label="Filtrar por tipo de problema">
            <span className="mr-1 text-[12px] font-medium text-ink-600">O que falta:</span>
            <button type="button" onClick={() => setTipoServico('')} className={cn('rounded-full border px-2.5 py-1 text-[12px] font-medium transition-colors', !tipoServico ? 'border-brand-600 bg-brand-600 text-white' : 'border-ink-200 bg-white text-ink-700 hover:border-brand-400')}>Todos ({int(filas.servicos.length)})</button>
            {tiposServico.map(([tipo, n]) => (
              <button key={tipo} type="button" onClick={() => setTipoServico(tipo === tipoServico ? '' : tipo)} className={cn('rounded-full border px-2.5 py-1 text-[12px] font-medium transition-colors', tipoServico === tipo ? 'border-brand-600 bg-brand-600 text-white' : 'border-ink-200 bg-white text-ink-700 hover:border-brand-400')}>{tipo} ({int(n)})</button>
            ))}
          </div>
        )}
        {escolhida === 'projeto' && filas.projeto.length > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-teal-800">
            <span>O projeto de cada contrato já vem na planilha de Contratos e Serviços importada: preencha de uma vez os que têm um só projeto nos itens.</span>
            <Button size="sm" className="ml-auto" loading={projetosLote.isPending} onClick={() => projetosLote.mutate()}>Preencher pela planilha</Button>
          </div>
        )}
        {escolhida === 'empresas' && semContrato > 0 && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-teal-800">
            <span><b>{int(semContrato)}</b> empresa(s) desta fila não têm nenhum contrato. Não precisam de cadastro no Omie.</span>
            <Button size="sm" className="ml-auto" loading={emLote.isPending} onClick={() => { void confirmar(`Dispensar o cadastro das ${semContrato} empresas sem contrato? Elas saem da fila e podem ser retomadas depois.`).then((ok) => { if (ok) { emLote.mutate(); } })}}>Dispensar as sem contrato</Button>
          </div>
        )}
        {carregando ? <Spinner /> : (
          <Esteira key={escolhida === 'servicos' ? `servicos|${tipoServico}` : escolhida} chaves={escolhida === 'servicos' ? chavesServicos : filas[escolhida]} onFechar={onClose}
            item={(chave, ctl) => escolhida === 'empresas'
              ? <CartaoEmpresa cnpj={chave} ctl={ctl} />
              : escolhida === 'servicos'
              ? <CartaoServico chave={chave} info={servicosInfo.get(chave)} ctl={ctl} onAbrirContrato={(n) => { onClose(); onAbrirContrato(n) }} />
              : <CartaoContrato numero={chave} fila={escolhida} contratos={contratos} ctl={ctl} onAbrirContrato={(n) => { onClose(); onAbrirContrato(n) }} />} />
        )}
        {escolhida === 'empresas' && dispensadas.length > 0 && <Dispensadas lista={dispensadas} />}
      </div>
    </Modal>
  )
}

export interface Controle { proximo: (resolvido: boolean) => void; anterior: () => void; pode: { anterior: boolean }; posicao: number; total: number }

/** Esteira: percorre uma lista fixa (tirada ao abrir a fila) um item por vez, sem voltar ao que já foi resolvido. */
export function Esteira({ chaves, item, onFechar }: { chaves: string[]; item: (chave: string, ctl: Controle) => ReactNode; onFechar: () => void }) {
  const [lista, setLista] = useState<string[]>(() => chaves)
  const [idx, setIdx] = useState(0)
  const [resolvidas, setResolvidas] = useState(0)
  const [puladas, setPuladas] = useState<string[]>([])
  const proximo = (resolvido: boolean) => {
    if (resolvido) setResolvidas((n) => n + 1); else setPuladas((p) => [...p, lista[idx]])
    setIdx((i) => i + 1)
  }
  if (!lista.length) return <div className="flex flex-col items-center gap-2 py-12 text-center text-ink-600"><CheckCircle2 className="size-8 text-teal-500" aria-hidden /><p className="font-medium text-ink-800">Nada pendente nesta fila.</p></div>
  if (idx >= lista.length) {
    return (
      <div className="flex flex-col items-center gap-3 py-10 text-center">
        <CheckCircle2 className="size-9 text-teal-500" aria-hidden />
        <p className="font-display text-[17px] font-medium text-ink-900">Fila concluída</p>
        <p className="text-ink-600">{int(resolvidas)} salva(s){puladas.length ? ` · ${int(puladas.length)} pulada(s)` : ''}</p>
        <div className="flex gap-2">
          {puladas.length > 0 && <Button onClick={() => { setLista(puladas); setPuladas([]); setIdx(0); setResolvidas(0) }}>Revisar as puladas</Button>}
          <Button variant="primary" onClick={onFechar}>Fechar</Button>
        </div>
      </div>
    )
  }
  const ctl: Controle = { proximo, anterior: () => setIdx((i) => Math.max(0, i - 1)), pode: { anterior: idx > 0 }, posicao: idx + 1, total: lista.length }
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3">
        <div className="h-1.5 min-w-0 flex-1 rounded-full bg-ink-100"><div className="h-full rounded-full bg-teal-500 transition-all" style={{ width: `${(idx / lista.length) * 100}%` }} /></div>
        <span className="tabular whitespace-nowrap text-[12px] text-ink-500">{idx + 1} de {int(lista.length)} · {int(resolvidas)} salva(s) · {int(puladas.length)} pulada(s)</span>
      </div>
      <div key={lista[idx]}>{item(lista[idx], ctl)}</div>
    </div>
  )
}

export function Rodape({ ctl, tentar, salvando, rotuloSalvar = 'Salvar e próxima', extra, semSalvar }: { ctl: Controle; tentar: () => void; salvando: boolean; rotuloSalvar?: string; extra?: ReactNode; semSalvar?: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-2 border-t border-ink-100 pt-3">
      <Button size="sm" variant="ghost" disabled={!ctl.pode.anterior} onClick={ctl.anterior}><ArrowLeft className="size-3.5" aria-hidden />Anterior</Button>
      <span className="mr-auto text-[12px] text-ink-400">* obrigatório · Ctrl + Enter salva e passa</span>
      {extra}
      <Button onClick={() => ctl.proximo(false)}><SkipForward className="size-4" aria-hidden />Pular</Button>
      {!semSalvar && <Button variant="primary" loading={salvando} onClick={tentar}>{rotuloSalvar}<ArrowRight className="size-4" aria-hidden /></Button>}
    </div>
  )
}

interface Obrigatorio { k: string; rotulo: string }
/** Itens obrigatórios: ao tentar salvar com algum vazio, avisa quais faltam (os campos ficam marcados) e só salva “assim mesmo” na segunda vez; o item continua na fila. */
function useObrigatorios(faltam: Obrigatorio[], alterou: boolean, salvar: () => void) {
  const [avisou, setAvisou] = useState(false)
  const aviso = avisou && faltam.length > 0
  const tentar = () => {
    if (faltam.length > 0 && !avisou) { setAvisou(true); return }
    if (!alterou) return
    salvar()
  }
  return {
    tentar, aviso, marcado: (k: string) => aviso && faltam.some((x) => x.k === k),
    rotulo: aviso && alterou ? 'Salvar assim mesmo' : 'Salvar e próxima',
    banner: aviso ? (
      <div role="alert" className="flex gap-2 rounded-lg border border-orange-200 bg-orange-50 px-3 py-2 text-[12.5px] text-orange-800">
        <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
        <div>
          <b>Faltam itens obrigatórios:</b> {faltam.map((x) => x.rotulo).join(', ')}.
          <div className="mt-0.5 text-orange-700">{alterou ? 'Preencha para resolver de vez ou clique em “Salvar assim mesmo”: o que você digitou é salvo e esta pendência continua na fila.' : 'Preencha, ou use “Pular” para deixar para depois.'}</div>
        </div>
      </div>
    ) : null,
  }
}
const invalido = '!border-danger-600'
const obrig = (marcado: boolean) => (marcado ? <span className="font-medium text-danger-700">Obrigatório</span> : undefined)

/** Enter vai para o próximo campo; Ctrl+Enter tenta salvar e passar para o próximo cartão. */
function useTeclado(tentar: () => void, pode: boolean) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => { ref.current?.querySelector<HTMLElement>('input:not([disabled]), select:not([disabled])')?.focus() }, [])
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== 'Enter') return
    if (e.ctrlKey || e.metaKey) { e.preventDefault(); if (pode) tentar(); return }
    const alvo = e.target as HTMLElement
    if (alvo.tagName !== 'INPUT') return
    e.preventDefault()
    const campos = [...(ref.current?.querySelectorAll<HTMLElement>('input:not([disabled]), select:not([disabled])') ?? [])]
    const i = campos.indexOf(alvo)
    if (i >= 0 && i < campos.length - 1) campos[i + 1].focus(); else if (pode) tentar()
  }
  return { ref, onKeyDown }
}

// ── Empresas ────────────────────────────────────────────────────────────────
const OBRIGATORIOS: Array<{ k: keyof Empresa & string; rotulo: string; uf?: boolean; largura?: string }> = [
  { k: 'cep', rotulo: 'CEP' }, { k: 'endereco', rotulo: 'Endereço', largura: 'sm:col-span-2' }, { k: 'numero', rotulo: 'Número' }, { k: 'bairro', rotulo: 'Bairro' },
  { k: 'cidade', rotulo: 'Cidade' }, { k: 'estado', rotulo: 'Estado', uf: true }, { k: 'email', rotulo: 'E-mail(s) (separe por ;)', largura: 'sm:col-span-2' },
]
const MAXIMOS: Record<string, number> = { razao_social: 60, nome_fantasia: 100, endereco: 60, bairro: 60, cidade: 40 }
const ROTULO_LONGO: Record<string, string> = { razao_social: 'Razão social', nome_fantasia: 'Nome fantasia', endereco: 'Endereço', bairro: 'Bairro', cidade: 'Cidade' }
const txt = (e: Empresa, k: string) => String((e as unknown as Record<string, unknown>)[k] ?? '')

function CartaoEmpresa({ cnpj, ctl }: { cnpj: string; ctl: Controle }) {
  const q = useEmpresa(cnpj)
  if (q.isLoading || !q.data) return <Spinner />
  return <FormEmpresa empresa={q.data} cnpj={cnpj} ctl={ctl} />
}

/** Dispensa permanente (a empresa sai da fila): escolhe o motivo e confirma. */
export function AcaoDispensa({ rotulo, motivos, padrao, onConfirmar, carregando }: { rotulo: string; motivos: readonly string[]; padrao: string; onConfirmar: (motivo: string) => void; carregando: boolean }) {
  const [aberto, setAberto] = useState(false)
  const [motivo, setMotivo] = useState(padrao)
  if (!aberto) return <Button variant="ghost" onClick={() => setAberto(true)} title="Tira da fila de vez (diferente de Pular, que só deixa para depois)">{rotulo}</Button>
  return (
    <span className="inline-flex items-center gap-1.5 rounded-lg border border-ink-200 bg-ink-50 p-1">
      <Select value={motivo} onChange={(e) => setMotivo(e.target.value)} className="h-8 w-44 text-[12.5px]" aria-label="Motivo">{motivos.map((m) => <option key={m}>{m}</option>)}</Select>
      <Button size="sm" variant="primary" loading={carregando} onClick={() => onConfirmar(motivo)}>Confirmar</Button>
      <Button size="sm" variant="ghost" onClick={() => setAberto(false)}>Cancelar</Button>
    </span>
  )
}

function Dispensadas({ lista }: { lista: PendenciaEmpresa[] }) {
  const qc = useQueryClient(); const toast = useToast()
  const retoma = useMutation({
    mutationFn: (cnpj: string) => retomarCadastroEmpresa(cnpj),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ['empresa'] }); toast('Empresa de volta à fila') },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível retomar', 'error'),
  })
  return (
    <Recolhivel titulo="Empresas dispensadas" resumo={`${int(lista.length)} fora da fila`}>
      <ul className="max-h-56 space-y-1 overflow-y-auto">
        {lista.map((p) => (
          <li key={p.cnpj} className="flex items-center gap-2">
            <span className="min-w-0 flex-1 truncate">{p.nome_fantasia || p.razao_social}</span>
            <Badge tone="neutral">{p.dispensa_motivo ?? '—'}</Badge>
            <Button size="sm" variant="ghost" loading={retoma.isPending && retoma.variables === p.cnpj} onClick={() => retoma.mutate(p.cnpj)}>Retomar</Button>
          </li>
        ))}
      </ul>
    </Recolhivel>
  )
}

function FormEmpresa({ empresa, cnpj, ctl }: { empresa: Empresa; cnpj: string; ctl: Controle }) {
  const qc = useQueryClient(); const toast = useToast()
  const contratos = usePendenciasEmpresas().data?.find((p) => p.cnpj === cnpj)?.contratos
  const dispensa = useMutation({
    mutationFn: (motivo: string) => dispensarCadastroEmpresa(cnpj, motivo),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ['empresa'] }); toast('Cadastro dispensado: a empresa saiu da fila'); ctl.proximo(true) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível dispensar', 'error'),
  })
  // o que mostrar (fixado ao abrir o cartão): obrigatórios do Omie ainda vazios + textos que passam do tamanho máximo
  const [campos] = useState(() => {
    const faltando = OBRIGATORIOS.filter((c) => !txt(empresa, c.k).trim())
    const longos = Object.keys(MAXIMOS).filter((k) => txt(empresa, k).length > MAXIMOS[k]).map((k) => ({ k: k as keyof Empresa & string, rotulo: `${ROTULO_LONGO[k]} (máx. ${MAXIMOS[k]})`, uf: false, largura: 'sm:col-span-2' }))
    return [...faltando, ...longos.filter((l) => !faltando.some((f) => f.k === l.k))]
  })
  const [v, setV] = useState<Record<string, string>>(() => Object.fromEntries(campos.map((c) => [c.k, txt(empresa, c.k)])))
  const alterados = campos.filter((c) => v[c.k] !== txt(empresa, c.k))
  const salva = useMutation({
    mutationFn: () => salvarEmpresa(cnpj, Object.fromEntries(alterados.map((c) => [c.k, v[c.k].trim() === '' ? null : v[c.k].trim()]))),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ['empresa'] }); await invalidarContrato(qc); toast('Empresa salva'); ctl.proximo(true) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  const faltam: Obrigatorio[] = campos.filter((c) => (MAXIMOS[c.k] != null ? v[c.k].trim() === '' || v[c.k].length > MAXIMOS[c.k] : v[c.k].trim() === '')).map((c) => ({ k: c.k, rotulo: c.rotulo.replace(/\s*\(.*\)$/, '') }))
  const ob = useObrigatorios(faltam, alterados.length > 0, () => salva.mutate())
  const t = useTeclado(ob.tentar, !salva.isPending)
  return (
    <div ref={t.ref} onKeyDown={t.onKeyDown} className="space-y-4 rounded-xl border border-ink-100 p-4">
      <div>
        <div className="font-display text-[16px] font-medium text-ink-900">{empresa.nome_fantasia || empresa.razao_social}</div>
        <div className="mt-0.5 text-[12.5px] text-ink-500">{empresa.razao_social !== empresa.nome_fantasia && empresa.nome_fantasia ? `${empresa.razao_social} · ` : ''}<span className="tabular">{formataDocumento(cnpj)}</span>{contratos != null && <Badge tone={contratos === 0 ? 'info' : 'neutral'} className="ml-2">{contratos === 0 ? 'sem contrato' : `${contratos} contrato(s)`}</Badge>}</div>
      </div>
      {!campos.length ? <p className="text-ink-600">Esta empresa já está completa para o Omie.</p> : (
        <div className="grid gap-3 sm:grid-cols-3">
          {campos.map((c) => {
            const longo = MAXIMOS[c.k] != null
            const excede = longo && v[c.k].length > MAXIMOS[c.k]
            return (
              <Field key={c.k} label={`${c.rotulo} *`} className={c.largura}
                hint={longo && (excede || v[c.k].length > MAXIMOS[c.k] * 0.8) ? <span className={cn(excede && 'font-medium text-danger-700')}>{int(v[c.k].length)} / {MAXIMOS[c.k]} caracteres</span> : obrig(ob.marcado(c.k))}>
                {c.uf
                  ? <Select className={cn(ob.marcado(c.k) && invalido)} value={v[c.k]} onChange={(e) => setV((o) => ({ ...o, [c.k]: e.target.value }))}><option value="">—</option>{UFS.map((u) => <option key={u}>{u}</option>)}</Select>
                  : <Input className={cn((ob.marcado(c.k) || excede) && invalido)} value={v[c.k]} onChange={(e) => setV((o) => ({ ...o, [c.k]: e.target.value }))} inputMode={c.k === 'cep' ? 'numeric' : undefined} />}
              </Field>
            )
          })}
        </div>
      )}
      {ob.banner}
      <Rodape ctl={ctl} tentar={ob.tentar} salvando={salva.isPending} rotuloSalvar={ob.rotulo}
        extra={<AcaoDispensa rotulo="Dispensar cadastro…" motivos={MOTIVOS_DISPENSA} padrao={contratos === 0 ? 'Sem contrato' : 'Uso interno'} carregando={dispensa.isPending} onConfirmar={(m) => dispensa.mutate(m)} />} />
    </div>
  )
}

// ── Contratos ───────────────────────────────────────────────────────────────
const SITUACOES = ['Ativo', 'Suspenso', 'Cancelado'] as const
const maisMeses = (iso: string | null, n: number) => { const d = new Date(`${(iso ?? new Date().toISOString().slice(0, 10))}T12:00:00`); d.setMonth(d.getMonth() + n); return d.toISOString().slice(0, 10) }

function CartaoContrato({ numero, fila, contratos, ctl, onAbrirContrato }: { numero: string; fila: FilaContrato; contratos: ContratoLinha[]; ctl: Controle; onAbrirContrato: (n: string) => void }) {
  const c = contratos.find((x) => x.numero === numero)
  const qc = useQueryClient(); const toast = useToast()
  const [indice, setIndice] = useState(c?.indice ?? ''); const [modelo, setModelo] = useState(c?.modelo_renovacao ?? ''); const [pagamento, setPagamento] = useState('')
  const sugestoes = useProjetosDaPlanilha(fila === 'projeto' ? numero : null).data ?? []
  const [projeto, setProjeto] = useState(c?.projeto_omie ?? '')
  useEffect(() => { if (fila === 'projeto' && !projeto && sugestoes.length === 1) setProjeto(sugestoes[0].projeto_omie) }, [fila, projeto, sugestoes])
  const [vigencia, setVigencia] = useState(c?.vigencia_final ?? ''); const [situacao, setSituacao] = useState<string>(c?.situacao ?? 'Ativo')
  // o contrato sem serviço pode receber vários de uma vez: um formulário por serviço (os extras em branco são ignorados)
  const [vinculando, setVinculando] = useState(false)
  const [servicos, setServicos] = useState<ServicoForm[]>(() => [servicoVazio()])
  const emBranco = (s: ServicoForm) => !s.codigo.trim() && !s.produto.trim()
  const preenchidos = servicos.filter((s, k) => k === 0 || !emBranco(s))

  // o que muda e o que é obrigatório em cada fila
  const campos = useMemo((): Record<string, unknown> => {
    if (!c) return {}
    if (fila === 'renovacao') return { ...(indice && indice !== c.indice ? { indice } : {}), ...(modelo && modelo !== c.modelo_renovacao ? { modelo_renovacao: modelo } : {}), ...(pagamento ? { tipo_pagamento: pagamento } : {}) }
    if (fila === 'projeto') return projeto.trim() && projeto.trim() !== (c.projeto_omie ?? '') ? { projeto_omie: projeto.trim() } : {}
    if (fila === 'vigencia') return { ...(vigencia && vigencia !== c.vigencia_final ? { vigencia_final: vigencia } : {}), ...(situacao !== c.situacao ? { situacao } : {}) }
    return {}
  }, [c, fila, indice, modelo, pagamento, projeto, vigencia, situacao])
  const erroServ = fila === 'servico' ? (() => { for (const [k, s] of preenchidos.entries()) { const e = erroServico(s); if (e) return preenchidos.length > 1 ? `Serviço ${k + 1}: ${e}` : e } return null })() : null
  const faltam: Obrigatorio[] = fila === 'renovacao' ? [...(!indice ? [{ k: 'indice', rotulo: 'Índice de reajuste' }] : []), ...(!modelo ? [{ k: 'modelo', rotulo: 'Tipo de renovação' }] : [])]
    : fila === 'projeto' ? (!projeto.trim() ? [{ k: 'projeto', rotulo: 'Projeto no Omie' }] : [])
    : fila === 'vigencia' ? (!vigencia ? [{ k: 'vigencia', rotulo: 'Vigência final' }] : [])
    : fila === 'unidade' ? []
    : erroServ ? [{ k: 'servico', rotulo: erroServ.replace(/\.$/, '') }] : []
  const alterou = fila === 'servico' ? !erroServ : Object.keys(campos).length > 0

  const salva = useMutation({
    mutationFn: async (outro: boolean) => {
      if (fila === 'servico') { for (const s of preenchidos) await salvarServicoContrato(numero, payloadServico(s)) } else await atualizarContrato(numero, campos)
      return outro
    },
    onSuccess: async (outro) => {
      await invalidarContrato(qc); toast(fila === 'servico' ? (preenchidos.length > 1 ? `${preenchidos.length} serviços lançados no contrato ${numero}` : `Serviço lançado no contrato ${numero}`) : `Contrato ${numero} salvo`)
      if (outro) setServicos([servicoVazio()]); else ctl.proximo(true)
    },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  const semServico = useMutation({
    mutationFn: (motivo: string) => revisarApontamentoContrato(numero, 'sem_servico', 'justificado', `${motivo}: este contrato não precisa de serviço cadastrado`),
    onSuccess: async () => { await invalidarContrato(qc); toast(`Contrato ${numero}: sem serviço de propósito`); ctl.proximo(true) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível registrar', 'error'),
  })
  const justifica = useMutation({
    mutationFn: ({ tipo, motivo, texto }: { tipo: 'sem_unidade'; motivo: string; texto: string }) => revisarApontamentoContrato(numero, tipo, 'justificado', `${motivo}: ${texto}`),
    onSuccess: async () => { await invalidarContrato(qc); toast(`Contrato ${numero}: apontamento justificado`); ctl.proximo(true) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível registrar', 'error'),
  })
  const executar = (outro = false) => {
    if (campos.situacao && campos.situacao !== 'Ativo') { void confirmar(`Mudar o status do contrato ${numero} para ${String(campos.situacao)}? A próxima importação do Omie pode trocar de novo.`).then((ok) => { if (ok) salva.mutate(outro) }); return }
    salva.mutate(outro)
  }
  const ob = useObrigatorios(faltam, alterou, () => executar(false))
  const t = useTeclado(ob.tentar, !salva.isPending)
  if (!c) return <p className="rounded-xl border border-ink-100 p-4 text-ink-500">Este contrato já não está nesta fila. <Button size="sm" className="ml-2" onClick={() => ctl.proximo(true)}>Próxima</Button></p>
  return (
    <div ref={t.ref} onKeyDown={t.onKeyDown} className="space-y-4 rounded-xl border border-ink-100 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="font-display text-[16px] font-medium text-ink-900">{c.cliente ?? '—'}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-ink-500">
            <Badge tone="brand">Contrato {c.numero}</Badge>
            <span className="tabular">{formataDocumento(c.cnpj)}</span>
            <span className="tabular">{c.vigencia_inicial ? dateBR(c.vigencia_inicial) : '—'} → {c.vigencia_final ? dateBR(c.vigencia_final) : '—'}</span>
            <span className="tabular">{brl(c.valor_calculado ?? c.valor_mensal)}</span>
          </div>
        </div>
        <Button size="sm" variant="ghost" onClick={() => onAbrirContrato(numero)} title="Abre a ficha completa do contrato"><ExternalLink className="size-3.5" aria-hidden />Abrir ficha</Button>
      </div>

      {fila === 'renovacao' && (
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Índice de reajuste *" hint={obrig(ob.marcado('indice'))}><Select className={cn(ob.marcado('indice') && invalido)} value={indice} onChange={(e) => setIndice(e.target.value)}><option value="">—</option>{INDICES_APLICAVEIS.map((i) => <option key={i}>{i}</option>)}</Select></Field>
          <Field label="Tipo de renovação *" hint={obrig(ob.marcado('modelo'))}><Select className={cn(ob.marcado('modelo') && invalido)} value={modelo} onChange={(e) => setModelo(e.target.value)}><option value="">—</option><option>Automática</option><option>Aditivo</option></Select></Field>
          <Field label="Pagamento (opcional)"><Select value={pagamento} onChange={(e) => setPagamento(e.target.value)}><option value="">manter</option><option>Pré-Pago</option><option>Pós-Pago</option></Select></Field>
        </div>
      )}
      {fila === 'projeto' && (
        <Field label="Projeto no Omie *" hint={obrig(ob.marcado('projeto')) ?? (sugestoes.length ? `Na planilha importada: ${sugestoes.map((s) => `${s.projeto_omie} (${s.qtd} ${s.qtd === 1 ? 'item' : 'itens'})`).join(' · ')}` : 'Tipo do contrato no Omie: define como o faturamento é calculado; sem itens na planilha ainda')}><Select className={cn(ob.marcado('projeto') && invalido)} value={projeto} onChange={(e) => setProjeto(e.target.value)}><option value="">—</option>{projeto && !(TIPOS_PROJETO as readonly string[]).includes(projeto) && <option>{projeto}</option>}{TIPOS_PROJETO.map((p) => <option key={p}>{p}</option>)}</Select></Field>
      )}
      {fila === 'vigencia' && (
        <div className="space-y-2">
          <p className="rounded-lg bg-teal-50 px-3 py-2 text-[12.5px] text-teal-800">A vigência final já passou. Sem assinatura e mantendo os serviços, o contrato se renova sozinho: informe a nova vigência final ou troque o status se ele não segue ativo.</p>
          <div className="grid items-end gap-3 sm:grid-cols-3">
            <Field label="Vigência final *" hint={obrig(ob.marcado('vigencia'))}><Input className={cn(ob.marcado('vigencia') && invalido)} type="date" value={vigencia} onChange={(e) => setVigencia(e.target.value)} /></Field>
            <div className="flex gap-1.5 pb-0.5"><Button size="sm" onClick={() => setVigencia(maisMeses(c.vigencia_final, 12))}>+12 meses</Button></div>
            <Field label="Status"><Select value={situacao} onChange={(e) => setSituacao(e.target.value)}>{SITUACOES.map((s) => <option key={s}>{s}</option>)}</Select></Field>
          </div>
        </div>
      )}
      {fila === 'unidade' && (
        <div className="space-y-2">
          <p className="rounded-lg bg-teal-50 px-3 py-2 text-[12.5px] text-teal-800">O contrato tem {int(c.qtd_servicos)} serviço(s), mas nenhuma unidade vinculada. Vincule as unidades do consolidado do Opslog aqui mesmo ou justifique por que ele não tem unidade.</p>
          <Button variant="primary" onClick={() => setVinculando(true)}>Vincular unidades a este contrato</Button>
          {vinculando && <VincularUnidadesContrato contrato={numero} competencia={`${todayISO().slice(0, 7)}-01`} onClose={() => setVinculando(false)} aoVincular={() => ctl.proximo(true)} />}
        </div>
      )}
      {fila === 'servico' && (
        <div className="space-y-2">
          <p className="rounded-lg bg-teal-50 px-3 py-2 text-[12.5px] text-teal-800">Contrato ativo sem nenhum serviço cadastrado. Escolha o serviço, o modo de cobrança e o valor (obrigatórios). Se o contrato tem mais de um serviço, use “Adicionar outro serviço” e salve todos de uma vez.</p>
          {servicos.map((s, k) => (
            <ServicoContratoForm key={k} s={s} onChange={(n) => setServicos((x) => x.map((y, i) => (i === k ? n : y)))} titulo={servicos.length > 1 ? `Serviço ${k + 1}${k === 0 ? ' *' : ''}` : 'Serviço *'}
              onRemover={k > 0 ? () => setServicos((x) => x.filter((_, i) => i !== k)) : undefined} />
          ))}
          <Button size="sm" onClick={() => setServicos((x) => [...x, servicoVazio()])}><Plus className="size-3.5" aria-hidden />Adicionar outro serviço</Button>
          {ob.marcado('servico') && <p className="text-[12px] font-medium text-danger-700">Obrigatório: {erroServ}</p>}
        </div>
      )}

      {ob.banner}
      <Rodape ctl={ctl} tentar={ob.tentar} salvando={salva.isPending} rotuloSalvar={ob.rotulo} semSalvar={fila === 'unidade'}
        extra={fila === 'servico' ? <AcaoDispensa rotulo="Sem serviço de propósito…" motivos={['Uso interno', 'Teste', 'Outro']} padrao="Uso interno" carregando={semServico.isPending} onConfirmar={(m) => semServico.mutate(m)} />
          : fila === 'unidade' ? <AcaoDispensa rotulo="Sem unidade de propósito…" motivos={MOTIVOS_UNIDADE} padrao="Serviço sem placa ou unidade" carregando={justifica.isPending} onConfirmar={(m) => justifica.mutate({ tipo: 'sem_unidade', motivo: m, texto: 'o contrato não precisa de unidade vinculada' })} />
          : undefined} />
    </div>
  )
}

// ── Serviços a completar ────────────────────────────────────────────────────
function CartaoServico({ chave, info, ctl, onAbrirContrato }: { chave: string; info?: ServicoACompletar; ctl: Controle; onAbrirContrato: (n: string) => void }) {
  const [numero, codigo] = chave.split('|')
  const q = useFichaContrato(numero)
  if (q.isLoading || !q.data) return <Spinner />
  return <FormServico f={q.data} s={q.data.servicos.find((x) => x.codigo_produto === codigo)} numero={numero} codigo={codigo} info={info} ctl={ctl} onAbrirContrato={onAbrirContrato} />
}

function FormServico({ f, s, numero, codigo, info, ctl, onAbrirContrato }: { f: FichaContrato; s?: ServicoFicha; numero: string; codigo: string; info?: ServicoACompletar; ctl: Controle; onAbrirContrato: (n: string) => void }) {
  const qc = useQueryClient(); const toast = useToast()
  const [form, setForm] = useState<ServicoForm>(() => (s ? formDoServico(s) : { ...servicoVazio(), codigo }))
  const exigirInicio = !!info?.problemas.some((p) => /Primeiro faturamento/.test(p))
  const erro = erroServico(form, exigirInicio)
  const salva = useMutation({
    mutationFn: async () => {
      const p = payloadServico(form)
      if (s && s.origem === 'cadastro' && form.modo !== 'POR KIT') {
        // serviço com itens nas unidades: o preço vale para todos eles (o mesmo da ficha do contrato) e o último mês é recalculado
        const campos = Object.fromEntries(['modo', 'valor_fixo', 'placa_fixo', 'fx1_qtd', 'fx1_valor', 'fx2_qtd', 'fx2_valor', 'fx3_qtd', 'fx3_valor', 'fx4_qtd', 'fx4_valor', 'fx5_qtd', 'fx5_valor', 'faixa_modo', 'faixa1_por_placa', 'faixa_por_unidade'].map((k) => [k, p[k] ?? null]))
        await atualizarServicoContrato(numero, s.codigo_produto, campos, null, ['ATIVO', 'SUSPENSO'])
        if (f.faturamento.competencia) await recalcular(f.faturamento.competencia)
      } else await salvarServicoContrato(numero, p)
      await resolverValidar(numero, codigo)   // conferido e salvo: sai da lista de validar
    },
    onSuccess: async () => { await invalidarContrato(qc); toast(`Serviço ${codigo} do contrato ${numero} salvo`); ctl.proximo(true) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  const confirma = useMutation({
    mutationFn: () => resolverValidar(numero, codigo),
    onSuccess: async () => { await invalidarContrato(qc); toast('Serviço validado'); ctl.proximo(true) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível validar', 'error'),
  })
  const faltam: Obrigatorio[] = erro ? [{ k: 'servico', rotulo: erro.replace(/\.$/, '') }] : []
  const ob = useObrigatorios(faltam, !erro, () => salva.mutate())
  const t = useTeclado(ob.tentar, !salva.isPending)
  if (!s) return <p className="rounded-xl border border-ink-100 p-4 text-ink-500">Este serviço já não está no contrato {numero}. <Button size="sm" className="ml-2" onClick={() => ctl.proximo(true)}>Próxima</Button></p>
  return (
    <div ref={t.ref} onKeyDown={t.onKeyDown} className="space-y-4 rounded-xl border border-ink-100 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="font-display text-[16px] font-medium text-ink-900">{f.cliente?.nome_fantasia ?? f.cliente?.razao_social ?? '—'}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12.5px] text-ink-500">
            <Badge tone="brand">Contrato {numero}</Badge>
            <span><b className="text-ink-700">{codigo}</b>{s.produto ? ` · ${s.produto}` : ''}</span>
            <span>{s.modo ?? 'sem modo'}</span>
            <span className="tabular">{s.unidades ? `${int(s.unidades)} unidade(s)` : 'sem unidades'}</span>
          </div>
        </div>
        <Button size="sm" variant="ghost" onClick={() => onAbrirContrato(numero)} title="Abre a ficha completa do contrato"><ExternalLink className="size-3.5" aria-hidden />Abrir ficha</Button>
      </div>
      {info && info.problemas.length > 0 && (
        <ul className="space-y-1">{info.problemas.map((p) => <li key={p} className="flex gap-2 rounded-lg bg-teal-50 px-3 py-1.5 text-[12.5px] text-teal-800"><AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />{p}</li>)}</ul>
      )}
      <ServicoContratoForm s={form} onChange={setForm} codigoFixo exigirInicio={exigirInicio} titulo="Valores do serviço *" />
      {ob.marcado('servico') && <p className="text-[12px] font-medium text-danger-700">Obrigatório: {erro}</p>}
      {ob.banner}
      <Rodape ctl={ctl} tentar={ob.tentar} salvando={salva.isPending} rotuloSalvar={ob.rotulo}
        extra={!erro && info?.problemas.some((p) => !/sem preencher|sem definir/.test(p)) ? <Button variant="ghost" loading={confirma.isPending} onClick={() => confirma.mutate()} title="Os valores já estão certos: só dá baixa no aviso de validar">Está correto, validar</Button> : undefined} />
    </div>
  )
}

import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, Calculator, Check, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Circle, Download, Pencil, Plus, Search, Trash2, Upload } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { aplicarRecalculoPendente, calcularFaturamento, resolverSemPendencia, useFilaFechamento, useRecalculoPendente, useResolverSemPendencia, concluirConferencia, useConferenciaProgresso, useFatPainel, useFatVinculos, iniciarConferencia, reabrirConferencia, removerInativos, useFatConferencia, useFatItens, useFatMudancas, useFatResumo, type FatItem, type FatMudanca, type FatResumo } from '@/data/faturamentoCalc'
import { Badge, Button, Card, Empty, ErrorState, Input, MenuBotao, PageHeader, Segmented, Select, Spinner, Stat, td, th } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { ImportarCiclo } from '@/features/faturamento/ImportarCiclo'
import { useSuspensos } from '@/data/validacaoContrato'
import { RevisaoModos } from '@/features/faturamento/RevisaoModos'
import { AlertasSituacao } from '@/features/faturamento/AlertasSituacao'
import { ItemEditor, mostra, rotulo } from '@/features/faturamento/ItemEditor'
import { ContratosServicos, type FocoContratos } from '@/features/faturamento/ContratosServicos'
import { VincularUnidades } from '@/features/faturamento/VincularUnidades'
import { ALERTA_VINCULO } from '@/features/faturamento/VinculosDoContrato'
import { EmpresasAba, UnidadesAba } from '@/features/faturamento/UnidadesEmpresas'
import { NovoServico, type Preenchimento } from '@/features/faturamento/NovoServico'
import { ResolverMesModal, useConferenciaCompleta, usePendenciasDoMes, type AbaResolver } from '@/features/faturamento/ResolverMes'
import { ImplantacoesMes } from '@/features/faturamento/ImplantacoesMes'
import { QualidadeFechamento } from '@/features/faturamento/QualidadeFechamento'
import { usePersistentState } from '@/lib/usePersistentState'
import { addMonthsISO, brl, cn, competenciaLabel, dateBR, int, todayISO } from '@/lib/format'
import { aba, exportarXlsxAbas } from '@/lib/exportXlsx'
import { invalidarFaturamento } from '@/data/invalidar'
import { confirmar, perguntar } from '@/components/Dialogo'

type Aba = 'contratos' | 'implantacoes' | 'unidades' | 'empresas' | 'vincular' | 'cadastro' | 'mudancas' | 'qualidade'
const ABAS: Aba[] = ['contratos', 'implantacoes', 'unidades', 'empresas', 'vincular', 'cadastro', 'mudancas', 'qualidade']

const dif = (n: number) => `${n > 0 ? '+' : ''}${brl(n)}`

export default function FaturamentoCalculo() {
  const { can } = useAuth()
  const qc = useQueryClient()
  const toast = useToast()
  const mesAtual = `${todayISO().slice(0, 7)}-01`
  // a página volta como foi deixada: mês, aba e (nos contratos) filtros e ordem
  const [competencia, setCompetencia] = usePersistentState('profin:fat:competencia', mesAtual, (v) => typeof v === 'string' && /^\d{4}-\d{2}-01$/.test(v))
  const [aba, setAba] = usePersistentState<Aba>('profin:fat:aba', 'contratos', (v) => ABAS.includes(v as Aba))
  const [foco, setFoco] = useState<FocoContratos>({ n: 0 })
  const abasRef = useRef<HTMLDivElement>(null)
  const [params, setParams] = useSearchParams()
  /** Vai para a aba (com o filtro pedido) e rola até ela, para o clique nunca parecer parado. */
  const ir = (destino: Aba, f?: Omit<FocoContratos, 'n'>) => {
    setAba(destino)
    if (destino === 'contratos') setFoco((x) => ({ ...f, n: x.n + 1 }))
    window.setTimeout(() => abasRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 60)
  }
  const [importando, setImportando] = useState(false)
  const [editando, setEditando] = useState<FatItem | null>(null)
  const [cadastrando, setCadastrando] = useState<{ aberto: boolean; ini: Preenchimento | null }>({ aberto: false, ini: null })
  const cadastrar = (ini: Preenchimento | null = null) => setCadastrando({ aberto: true, ini })
  const podeEditar = can('importar')
  const fechado = !!useFatConferencia(competencia).data?.concluida_em
  const [resolver, setResolver] = useState<AbaResolver | null>(null)
  const pendMes = usePendenciasDoMes(competencia)
  // link direto vindo de outras páginas: /calculo-faturamento?competencia=AAAA-MM-01&contrato=NUMERO
  useEffect(() => {
    const comp = params.get('competencia'); const ctr = params.get('contrato'); const busca = params.get('busca')
    if (!comp && !ctr && !busca) return
    if (comp && /^\d{4}-\d{2}-01$/.test(comp)) setCompetencia(comp)
    if (ctr) { setAba('contratos'); setFoco((x) => ({ n: x.n + 1, busca: ctr, abrir: ctr })) }
    else if (busca) { setAba('contratos'); setFoco((x) => ({ n: x.n + 1, busca })) }
    // limpa só os parâmetros consumidos aqui (preserva ?cliente= etc.)
    setParams((p) => {
      const n = new URLSearchParams(p)
      ;['competencia', 'contrato', 'busca'].forEach((k) => n.delete(k))
      return n
    }, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params])

  const resumo = useFatResumo(competencia)
  const itens = useFatItens()
  const itemPorId = useMemo(() => new Map((itens.data ?? []).map((i) => [i.id, i] as const)), [itens.data])
  const r = resumo.data

  const calcular = useMutation({
    mutationFn: () => calcularFaturamento(competencia),
    onSuccess: async (x) => { await invalidarFaturamento(qc); toast(`Faturamento calculado (${int(x.linhas)} linhas${x.duracao_ms != null ? ` em ${(x.duracao_ms / 1000).toFixed(1).replace('.', ',')} s` : ''})${x.contratos_travados ? ` · ${int(x.contratos_travados)} contrato(s) com checklist marcado foram mantidos como estavam` : ''}${x.uso_anterior ? '' : ' · sem o consolidado do mês anterior: a comparação de placas fica em branco'}`) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível calcular', 'error'),
  })

  // migração que mudou a regra do cálculo deixa um aviso: ao abrir a página, o mês em andamento é recalculado sozinho
  const recalcPend = useRecalculoPendente(podeEditar)
  const recalcFeito = useRef(false)
  useEffect(() => {
    if (!podeEditar || recalcFeito.current || !recalcPend.data?.length) return
    recalcFeito.current = true
    aplicarRecalculoPendente()
      .then(async (x) => { await invalidarFaturamento(qc); toast(x.calculado ? `Regra de cálculo atualizada: ${competenciaLabel(x.competencia ?? competencia)} foi recalculado sozinho (${int(x.linhas ?? 0)} linhas).` : 'Regra de cálculo atualizada: não havia mês aberto com consolidado para recalcular.') })
      .catch((e) => { recalcFeito.current = false; toast(e instanceof Error ? e.message : 'Não foi possível recalcular o mês sozinho', 'error') })
  }, [podeEditar, recalcPend.data]) // eslint-disable-line react-hooks/exhaustive-deps
  const semUso = !!r && r.uso.unidades === 0
  const semCalculo = !!r && r.uso.unidades > 0 && r.calculo.linhas === 0
  const semPend = useResolverSemPendencia(competencia, podeEditar && !fechado)
  const resolverSem = useMutation({
    mutationFn: () => resolverSemPendencia(competencia),
    onSuccess: async (x) => { await invalidarFaturamento(qc); toast(`${int(x.contratos)} contrato(s) marcado(s) como conferido(s) automaticamente`) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível resolver os contratos', 'error'),
  })

  return (
    <div>
      <PageHeader title="Cálculo de faturamento"
        subtitle="Calcula o faturamento de cada contrato pelo uso do mês (placas por unidade) e pelo cadastro, compara com o mês anterior e aponta o que está divergente. Nada é enviado ao Omie."
        actions={<>
          {podeEditar && !fechado && <Button onClick={() => setResolver('contratos')} title="Percorre os contratos do mês e as unidades novas, um cartão por vez">Resolver o mês{pendMes.contratos.length + pendMes.unidades.length > 0 ? ` (${pendMes.contratos.length + pendMes.unidades.length})` : ''}</Button>}
          {podeEditar && <Button disabled={fechado} title={fechado ? 'Faturamento fechado: o mês não recebe nova importação' : undefined} onClick={() => setImportando(true)}><Upload className="size-4" aria-hidden />Importar</Button>}
          {podeEditar && <MenuBotao align="right" rotulo="Mais ações" itens={[
            { rotulo: 'Cadastrar cliente / serviço', descricao: 'Novo cliente, contrato ou serviço no cadastro', onClick: () => cadastrar() },
            { rotulo: `Resolver os sem mudança${(semPend.data?.contratos ?? 0) > 0 ? ` (${semPend.data!.contratos})` : ''}`, descricao: 'Marca como conferidos os contratos que não mudaram em relação ao mês anterior, sem pendência e sem desconto', desabilitado: fechado || (semPend.data?.contratos ?? 0) === 0 || resolverSem.isPending, onClick: () => { const n = semPend.data?.contratos ?? 0; void confirmar(`Marcar como conferidos ${n} contrato(s) que não mudaram em relação ao mês anterior (${brl(semPend.data?.valor ?? 0)}), sem pendência e sem desconto? Dá para destravar um a um depois.`).then((ok) => { if (ok) resolverSem.mutate() }) } },
          ]} />}
          {podeEditar && <Button variant="primary" loading={calcular.isPending} disabled={semUso || fechado} title={fechado ? 'Faturamento fechado: o cálculo deste mês não pode mais ser refeito' : undefined} onClick={() => calcular.mutate()}><Calculator className="size-4" aria-hidden />Calcular faturamento</Button>}
        </>} />

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1 rounded-lg border border-ink-200 bg-white">
          <button aria-label="Mês anterior" onClick={() => setCompetencia(addMonthsISO(competencia, -1))} className="rounded-l-lg p-2 hover:bg-ink-100"><ChevronLeft className="size-4" /></button>
          <span className="min-w-44 text-center text-sm font-medium">Competência {competenciaLabel(competencia)}</span>
          <button aria-label="Próximo mês" onClick={() => setCompetencia(addMonthsISO(competencia, 1))} className="rounded-r-lg p-2 hover:bg-ink-100"><ChevronRight className="size-4" /></button>
        </div>
        {r && <p className="text-[13px] text-ink-500">Comparado com {competenciaLabel(r.anterior)}{r.calculo.calculado_em ? ` · calculado em ${dateBR(r.calculo.calculado_em)}` : ''}.</p>}
      </div>

      <ConferenciaMes competencia={competencia} podeEditar={podeEditar} />

      {semUso && <Aviso>Falta o <b>consolidado do Opslog</b> de {competenciaLabel(competencia)}. Use <b>Importar</b> para subir o consolidado e o cadastro (planilha de controle).</Aviso>}
      {semCalculo && <Aviso>O uso do mês está importado. Clique em <b>Calcular faturamento</b> para gerar o relatório.</Aviso>}
      {r && r.uso.unidades > 0 && r.uso_anterior.unidades === 0 && <Aviso tom="info">Sem o consolidado de {competenciaLabel(r.anterior)}, não dá para comparar placas e faixa com o mês anterior. A comparação de valor usa o que o contrato faturou no mês anterior (títulos emitidos, como na Análise de faturamento); contrato que não faturou antes fica sem comparação. A partir do próximo ciclo o uso do mês anterior já fica guardado.</Aviso>}

      <PassoAPasso competencia={competencia} resumo={r} podeEditar={podeEditar} onIr={ir} onCadastrar={() => cadastrar()} onImportar={() => setImportando(true)} onResolver={setResolver} />

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Uso do mês" value={int(r?.uso.unidades)} sub={`unidades · ${int(r?.uso.placas)} placas${r && r.uso_anterior.unidades ? ` · mês anterior ${int(r.uso_anterior.unidades)} un.` : ''}`} />
        <Stat label="Cadastro" value={int(r?.itens.ativos)} sub={`itens ativos de ${int(r?.itens.total)} · ${int(r?.itens.corrigidos)} corrigidos no ProFin`} />
        <Stat label="Contratos com alteração" value={int(r?.contratos.alterados)} tone={r?.contratos.alterados ? 'warn' : undefined} sub={`de ${int(r?.contratos.total)} contratos · ${int(r?.contratos.com_alteracao_uso)} por faixa/uso`} onClick={() => ir('contratos', { visao: 'alterados' })} />
        <Stat label="Faturamento calculado" value={brl(r?.contratos.valor_novo ?? 0)} tone="ok" sub={r && r.contratos.valor_referencia ? `referência ${brl(r.contratos.valor_referencia)} (${dif(r.contratos.valor_novo - r.contratos.valor_referencia)})` : 'sem referência de contratos'} />
        <Stat label="Para resolver" value={int((r?.excecoes.alertas ?? 0) + (r?.contratos.pendentes_manuais ?? 0))} tone={(r?.excecoes.alertas ?? 0) + (r?.contratos.pendentes_manuais ?? 0) ? 'danger' : undefined}
          sub={`${int(r?.excecoes.alertas)} alertas de cadastro · ${int(r?.contratos.pendentes_manuais)} valores manuais`} />
      </div>

      <div ref={abasRef} className="mb-3 flex scroll-mt-4 gap-1 border-b border-ink-100" role="tablist">
        {([['contratos', 'Contratos e serviços'], ['implantacoes', 'Implantações (OS)'], ['unidades', 'Unidades'], ['empresas', 'Empresas'], ['vincular', 'Vincular unidades'], ['cadastro', 'Cadastro (BASE)'], ['mudancas', 'Mudanças do cadastro'], ['qualidade', 'Qualidade do fechamento']] as const).map(([id, label]) => (
          <button key={id} role="tab" aria-selected={aba === id} onClick={() => setAba(id)}
            className={cn('-mb-px whitespace-nowrap border-b-2 px-4 py-2 text-sm font-medium', aba === id ? 'border-brand-600 text-brand-700' : 'border-transparent text-ink-500 hover:text-ink-900')}>{label}</button>
        ))}
      </div>

      {aba === 'contratos' && <ContratosServicos competencia={competencia} podeEditar={podeEditar} itemPorId={itemPorId} onEditar={setEditando} foco={foco} />}
      {aba === 'implantacoes' && <ImplantacoesMes competencia={competencia} podeEditar={podeEditar} onAbrirContrato={(c) => ir('contratos', { busca: c, abrir: c })} />}
      {aba === 'unidades' && <UnidadesAba competencia={competencia} podeEditar={podeEditar} />}
      {aba === 'empresas' && <EmpresasAba competencia={competencia} podeEditar={podeEditar} />}
      {aba === 'vincular' && <VincularUnidades competencia={competencia} podeEditar={podeEditar} />}
      {aba === 'mudancas' && <MudancasCadastro competencia={competencia} />}
      {aba === 'qualidade' && <QualidadeFechamento />}
      {aba === 'cadastro' && <AlertasSituacao competencia={competencia} podeEditar={podeEditar} />}
      {aba === 'cadastro' && <RevisaoModos competencia={competencia} podeEditar={podeEditar} />}
      {aba === 'cadastro' && <Cadastro itens={itens.data ?? []} carregando={itens.isLoading} podeEditar={podeEditar} podeRemover={can('configurar')} onEditar={setEditando} onCadastrar={cadastrar} />}

      <ImportarCiclo open={importando} onClose={() => setImportando(false)} competencia={competencia} itens={itens.data ?? []} />
      <NovoServico open={cadastrando.aberto} onClose={() => setCadastrando({ aberto: false, ini: null })} competencia={competencia} itens={itens.data ?? []} inicial={cadastrando.ini} />
      <ItemEditor item={editando} competencia={competencia} onClose={() => setEditando(null)} />
      {resolver && <ResolverMesModal competencia={competencia} inicial={resolver} onIr={(c) => ir('contratos', { busca: c, abrir: c })} onClose={() => setResolver(null)} />}
    </div>
  )
}

function Aviso({ children, tom = 'warn' }: { children: React.ReactNode; tom?: 'warn' | 'info' }) {
  return <div role="status" className={cn('mb-3 flex items-start gap-2 rounded-xl border px-4 py-2.5 text-[13px]', tom === 'warn' ? 'border-orange-200 bg-orange-50 text-orange-800' : 'border-brand-100 bg-brand-25 text-ink-700')}><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /><span>{children}</span></div>
}

/** Sinaliza o início (e a conclusão) da conferência do mês: quem iniciou, quando e quantos contratos já fecharam o checklist. */
function ConferenciaMes({ competencia, podeEditar }: { competencia: string; podeEditar: boolean }) {
  const { can } = useAuth()
  const qc = useQueryClient()
  const toast = useToast()
  const conf = useFatConferencia(competencia)
  const prog = useConferenciaProgresso(competencia).data
  const filaMes = usePendenciasDoMes(competencia)
  const filaFech = useFilaFechamento(competencia).data
  const completa = useConferenciaCompleta()
  const muda = useMutation({
    mutationFn: (v: { acao: 'iniciar' | 'concluir' | 'reabrir'; motivo?: string }) => (v.acao === 'iniciar' ? iniciarConferencia(competencia) : v.acao === 'concluir' ? concluirConferencia(competencia) : reabrirConferencia(competencia, v.motivo ?? '')),
    onSuccess: async (_r, v) => { await qc.invalidateQueries({ queryKey: ['fat'] }); toast(v.acao === 'iniciar' ? 'Conferência iniciada' : v.acao === 'concluir' ? 'Faturamento fechado: o cálculo do mês não pode mais ser editado' : 'Faturamento reaberto') },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  if (conf.isLoading || conf.error) return null
  const c = conf.data
  const totalContratos = prog?.total ?? 0
  const completos = prog?.completos ?? 0
  const quando = (v: string | null) => (v ? new Date(v).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' }) : '')
  const mes = competenciaLabel(competencia)
  if (!c?.iniciada_em) {
    return (
      <div role="status" className="mb-3 flex flex-wrap items-center gap-3 rounded-xl border border-orange-200 bg-orange-50 px-4 py-2.5 text-[13px] text-orange-800">
        <AlertTriangle className="size-4 shrink-0" aria-hidden /><span className="min-w-0 flex-1">A conferência de <b>{mes}</b> ainda não foi iniciada.</span>
        {podeEditar && <Button size="sm" variant="primary" loading={muda.isPending} onClick={() => muda.mutate({ acao: 'iniciar' })}>Iniciar conferência</Button>}
      </div>
    )
  }
  const concluida = !!c.concluida_em
  return (
    <div role="status" className={cn('mb-3 flex flex-wrap items-center gap-3 rounded-xl border px-4 py-2.5 text-[13px]', concluida ? 'border-emerald-200 bg-emerald-50 text-emerald-900' : 'border-brand-100 bg-brand-25 text-ink-700')}>
      {concluida ? <Check className="size-4 shrink-0 text-emerald-600" aria-hidden /> : <Circle className="size-4 shrink-0 text-brand-600" aria-hidden />}
      <span className="min-w-0 flex-1">
        Conferência de <b>{mes}</b> {concluida ? <>concluída em <b>{quando(c.concluida_em)}</b> por {c.concluida_por_nome ?? '—'}</> : <>em andamento desde <b>{quando(c.iniciada_em)}</b> por {c.iniciada_por_nome ?? '—'}</>}
        {totalContratos > 0 && <> · {completos} de {totalContratos} contratos com o checklist completo</>}
        {concluida && <span className="block text-[12px] text-ink-500">Iniciada em {quando(c.iniciada_em)} por {c.iniciada_por_nome ?? '—'}.</span>}
      </span>
      {concluida && <span className="text-[12px] font-medium text-emerald-800">Fechado: o cálculo deste mês não pode mais ser editado.</span>}
      {podeEditar && (concluida
        ? (can('configurar') ? <Button size="sm" variant="ghost" loading={muda.isPending} title="Só o administrador reabre um faturamento fechado, com motivo" onClick={() => { void perguntar(`Reabrir o faturamento de ${mes}? Só em caso excepcional. Escreva o motivo da reabertura.`, { titulo: 'Reabrir faturamento fechado', obrigatorio: true, minimo: 10, confirmar: 'Reabrir o mês' }).then((m) => { if (m) muda.mutate({ acao: 'reabrir', motivo: m }) }) }}>Reabrir (administrador)</Button> : null)
        : <Button size="sm" loading={muda.isPending} onClick={() => { void confirmar(`${filaMes.contratos.length || filaMes.unidades.length ? `Ainda há ${filaMes.contratos.length} contrato(s) e ${filaMes.unidades.length} unidade(s) por resolver em “Resolver o mês”.\n\n` : ''}${filaFech?.get('movimentacao')?.qtd || filaFech?.get('semitens')?.qtd ? `Também há ${filaFech?.get('movimentacao')?.qtd ?? 0} contrato(s) com movimentação a revisar e ${filaFech?.get('semitens')?.qtd ?? 0} com serviço sem itens nas unidades.\n\n` : ''}Concluir e fechar o faturamento de ${mes}? Depois de fechado, o cálculo do mês NÃO pode mais ser editado.${completa ? '\n\nLembrete: a conferência completa está ligada. Para o próximo período, mude o parâmetro “fat_resolver_todos” para 0 em Configurações.' : ''}`, { titulo: 'Concluir e fechar o mês', confirmar: 'Concluir e fechar', perigo: true }).then((ok) => { if (ok) muda.mutate({ acao: 'concluir' }) }) }}>Concluir e fechar o mês</Button>)}
    </div>
  )
}

/** O passo a passo da conferência mensal, com o que já está feito e o que falta neste ciclo. Cada botão leva à aba e ao filtro certos. */
function PassoAPasso({ competencia, resumo: r, podeEditar, onIr, onCadastrar, onImportar, onResolver }: { competencia: string; resumo?: FatResumo; podeEditar: boolean; onIr: (a: Aba, foco?: Omit<FocoContratos, 'n'>) => void; onCadastrar: () => void; onImportar: () => void; onResolver: (a: AbaResolver) => void }) {
  const painel = useFatPainel(competencia).data
  const pend = usePendenciasDoMes(competencia)
  const vincs = useFatVinculos(competencia).data
  const suspensos = useSuspensos(competencia).data ?? []
  const [aberto, setAberto] = useState(true)
  const fila = useFilaFechamento(competencia).data   // hook antes do return: a ordem dos hooks não pode mudar entre renders
  if (!r) return null
  const situacao = painel?.situacao_alertas ?? 0
  const consultas = painel?.consultas_implantacao ?? 0
  const aValidar = suspensos.filter((x) => !x.validado).length
  const pendentesRetencao = suspensos.filter((x) => x.resultado === 'pendente').length
  const vincPorTipo: Record<string, number> = {}
  for (const x of vincs ?? []) for (const a of x.alertas) vincPorTipo[a] = (vincPorTipo[a] ?? 0) + 1
  const vincAlertas = Object.values(vincPorTipo).reduce((s, n) => s + n, 0)
  const passos: Array<{ ok: boolean; titulo: string; detalhe: string; acao?: React.ReactNode }> = [
    { ok: r.uso.unidades > 0, titulo: 'Consolidado do mês', detalhe: r.uso.unidades ? `${int(r.uso.unidades)} unidades · ${int(r.uso.placas)} placas (${r.uso.arquivo ?? 'importado'})` : 'Gere os arquivos do Opslog no dia 20 e importe o consolidado', acao: podeEditar && !r.uso.unidades ? <Button size="sm" onClick={onImportar}>Importar</Button> : undefined },
    { ok: r.uso_anterior.unidades > 0, titulo: 'Consolidado do mês anterior', detalhe: r.uso_anterior.unidades ? `${int(r.uso_anterior.unidades)} unidades (para comparar placas e faixa)` : 'Opcional neste primeiro ciclo; depois o uso de cada mês fica guardado sozinho' },
    { ok: r.uso.unidades > 0 && pend.unidades.length === 0, titulo: 'Unidades e empresas novas validadas', detalhe: pend.unidades.length ? `${pend.unidades.length} unidade(s) do Opslog novas ou sem contrato ativo: valide o vínculo com o contrato, um por vez` : 'Todas as unidades com uso estão ligadas a um contrato ativo',
      acao: <div className="flex gap-1">{podeEditar && pend.unidades.length > 0 && <Button size="sm" variant="primary" onClick={() => onResolver('unidades')}>Validar unidades ({pend.unidades.length})</Button>}{podeEditar && <Button size="sm" variant="ghost" onClick={onCadastrar}>Cadastrar cliente / serviço</Button>}</div> },
    { ok: r.uso.unidades > 0 && situacao === 0, titulo: 'Situação das unidades × Opslog', detalhe: situacao ? `${situacao} alerta(s): ativo sem uso ou fora de operação, ou unidade operando sem cobrança (veja em Cadastro)` : 'Ativos e suspensos batem com o que o Opslog mostra', acao: situacao ? <Button size="sm" onClick={() => onIr('cadastro')}>Abrir o cadastro</Button> : undefined },
    { ok: aValidar === 0, titulo: 'Contratos suspensos validados', detalhe: aValidar ? `${aValidar} contrato(s) suspenso(s) no cálculo ainda sem validação: vai faturar ou NÃO IRÁ FATURAR (com a etapa do pipeline de cancelamento)?` : suspensos.length ? `Todos os ${suspensos.length} suspensos foram validados${pendentesRetencao ? ` · ${pendentesRetencao} em retenção (faturamento pendente)` : ''}` : 'Nenhum contrato suspenso no cálculo',
      acao: aValidar ? <Button size="sm" onClick={() => onIr('contratos', { visao: 'suspensos' })}>Ver contratos ({aValidar})</Button> : undefined },
    { ok: consultas === 0, titulo: 'Contratos que nunca faturaram', detalhe: consultas ? `${consultas} contrato(s) sem nenhum faturamento anterior: confirme se o serviço faturado não é de implantação` : 'Nenhum contrato sem faturamento anterior com consulta em aberto', acao: consultas ? <Button size="sm" onClick={() => onIr('contratos', { visao: 'nunca' })}>Consultar ({consultas})</Button> : undefined },
    { ok: r.calculo.linhas > 0, titulo: 'Faturamento calculado', detalhe: r.calculo.linhas ? `${int(r.calculo.linhas)} linhas calculadas` : 'Clique em Calcular faturamento depois de importar e cadastrar' },
    { ok: r.calculo.linhas > 0 && r.contratos.pendentes_manuais === 0, titulo: 'Valores manuais informados', detalhe: r.contratos.pendentes_manuais ? `${r.contratos.pendentes_manuais} linha(s) de Validação, Projeto 30- ou Colaborador sem valor (abra o contrato → Linhas do contrato)` : 'Nenhuma linha manual pendente', acao: r.contratos.pendentes_manuais ? <Button size="sm" onClick={() => onIr('contratos', { visao: 'manual' })}>Ver pendentes</Button> : undefined },
    { ok: r.anuais.pendentes === 0, titulo: 'Contratos anuais do mês', detalhe: r.anuais.total ? (r.anuais.pendentes ? `${r.anuais.pendentes} de ${r.anuais.total} contrato(s) anual(is) faturam neste mês e ainda não foram marcados (${brl(r.anuais.valor_pendente)} com placas adicionais)` : `${r.anuais.total} contrato(s) anual(is) do mês já faturados`) : 'Nenhum contrato anual fatura neste mês', acao: r.anuais.total ? <Link to="/contratos-anuais" className="text-[13px] font-medium text-brand-700 hover:underline">Abrir contratos anuais</Link> : undefined },
    { ok: !!vincs && vincAlertas === 0, titulo: 'Vínculos com os outros módulos', detalhe: vincAlertas ? `${vincAlertas} alerta(s): ${Object.entries(vincPorTipo).map(([k, n]) => `${n} ${ALERTA_VINCULO[k as keyof typeof ALERTA_VINCULO]?.rotulo.toLowerCase() ?? k}`).join(' · ')}` : 'Emitido no Omie, contratos anuais, renovações e descontos/isenções conferem com o cálculo', acao: vincAlertas ? <Button size="sm" onClick={() => onIr('contratos', { visao: 'vinculos' })}>Ver contratos ({vincAlertas})</Button> : undefined },
    { ok: !fila || !fila.get('movimentacao')?.qtd, titulo: 'Movimentações dos contratos revisadas', detalhe: fila?.get('movimentacao')?.qtd ? `${fila.get('movimentacao')!.qtd} contrato(s) com unidade ou serviço movimentado e ainda não revisado` : 'Nenhuma movimentação pendente de revisão', acao: fila?.get('movimentacao')?.qtd ? <Button size="sm" onClick={() => onIr('contratos', { visao: 'movimentacao' })}>Ver contratos ({fila.get('movimentacao')!.qtd})</Button> : undefined },
    { ok: !fila || !fila.get('semitens')?.qtd, titulo: 'Serviços do contrato com itens nas unidades', detalhe: fila?.get('semitens')?.qtd ? `${fila.get('semitens')!.qtd} contrato(s) com serviço cadastrado que ainda não tem itens nas unidades (não cobra por placa)` : 'Todos os serviços cadastrados têm itens nas unidades', acao: fila?.get('semitens')?.qtd ? <Button size="sm" onClick={() => onIr('contratos', { visao: 'semitens' })}>Ver contratos ({fila.get('semitens')!.qtd})</Button> : undefined },
    { ok: !fila || !fila.get('servico_inativo')?.qtd, titulo: 'Serviços inativos em todas as unidades', detalhe: fila?.get('servico_inativo')?.qtd ? `${fila.get('servico_inativo')!.qtd} contrato(s) com serviço que ficou inativo em todas as unidades: confira se é para ficar assim ou use “Ativar nas unidades” no contrato` : 'Nenhum serviço ficou inativo em todas as unidades por engano', acao: fila?.get('servico_inativo')?.qtd ? <Button size="sm" onClick={() => onIr('contratos', { visao: 'todos' })}>Abrir contratos</Button> : undefined },
    { ok: pend.totalContratos > 0 && pend.contratos.length === 0, titulo: 'Contratos resolvidos', detalhe: pend.totalContratos ? `${pend.totalContratos - pend.contratos.length} de ${pend.totalContratos} contratos resolvidos${pend.contratos.some((x) => x.desconto) ? ` · ${pend.contratos.filter((x) => x.desconto).length} com desconto a revisar` : ''}` : 'Calcule o faturamento para montar a fila de contratos do mês',
      acao: podeEditar && pend.contratos.length > 0 ? <Button size="sm" variant="primary" onClick={() => onResolver('contratos')}>Resolver contratos ({pend.contratos.length})</Button> : undefined },
  ]
  const automaticos = passos
  return (
    <Card className="mb-4">
      <button type="button" onClick={() => setAberto((v) => !v)} className="flex w-full items-center justify-between px-4 py-2.5 text-left" aria-expanded={aberto}>
        <span className="text-sm font-semibold text-ink-900">Passo a passo do ciclo <span className="font-normal text-ink-500">· {automaticos.filter((x) => x.ok).length} de {automaticos.length} verificações em dia</span>{automaticos.some((x) => !x.ok && x.titulo !== 'Consolidado do mês anterior') && <span className="ml-2 rounded bg-orange-100 px-1.5 py-0.5 text-[11px] font-medium text-orange-800">{automaticos.filter((x) => !x.ok && x.titulo !== 'Consolidado do mês anterior').length} pendência(s) para fechar o mês</span>}</span>
        {aberto ? <ChevronUp className="size-4" aria-hidden /> : <ChevronDown className="size-4" aria-hidden />}
      </button>
      {aberto && (
        <ol className="divide-y divide-ink-100 border-t border-ink-100">
          {passos.map((x, k) => (
            <li key={x.titulo} className="flex flex-wrap items-center gap-3 px-4 py-2 text-[13px]">
              {x.ok ? <Check className="size-4 shrink-0 text-emerald-600" aria-label="em dia" /> : <Circle className="size-4 shrink-0 text-ink-300" aria-label="pendente" />}
              <div className="min-w-0 flex-1"><span className="font-medium">{k + 1}. {x.titulo}</span><span className="block text-[12px] text-ink-500">{x.detalhe}</span></div>
              {x.acao}
            </li>
          ))}
        </ol>
      )}
    </Card>
  )
}

// ── Cadastro (BASE) ─────────────────────────────────────────────────────────
function Cadastro({ itens, carregando, podeEditar, podeRemover, onEditar, onCadastrar }: { itens: FatItem[]; carregando: boolean; podeEditar: boolean; podeRemover: boolean; onEditar: (i: FatItem) => void; onCadastrar: (ini: Preenchimento) => void }) {
  const [busca, setBusca] = useState('')
  const [status, setStatus] = useState('ATIVO')
  const [modo, setModo] = useState('')
  const [limite, setLimite] = useState(100)
  const qc = useQueryClient()
  const toast = useToast()
  const inativos = itens.filter((i) => i.status !== 'ATIVO').length
  const remover = useMutation({
    mutationFn: removerInativos,
    onSuccess: async (r) => { await invalidarFaturamento(qc); toast(`${int(r.removidos)} item(ns) removido(s) do cadastro (arquivados)${r.mantidos_ate_o_proximo_ciclo ? ` · ${int(r.mantidos_ate_o_proximo_ciclo)} ficam até o próximo ciclo fechar, pois cobraram no último` : ''}`) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível remover', 'error'),
  })
  const lista = useMemo(() => {
    const q = busca.trim().toLowerCase()
    return itens.filter((i) => (!status || i.status === status) && (!modo || i.modo === modo) && (!q || (i.empresa ?? '').toLowerCase().includes(q) || (i.unidade ?? '').toLowerCase().includes(q) || (i.contrato ?? '').toLowerCase().includes(q) || (i.codigo_produto ?? '').toLowerCase().includes(q)))
  }, [itens, busca, status, modo])
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative"><Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-ink-400" aria-hidden /><Input value={busca} onChange={(e) => { setBusca(e.target.value); setLimite(100) }} placeholder="Empresa, unidade, contrato ou serviço" className="w-72 pl-8" aria-label="Buscar" /></div>
        <Select value={status} onChange={(e) => { setStatus(e.target.value); setLimite(100) }} className="w-44" aria-label="Status"><option value="">Todo status</option>{['ATIVO', 'INATIVO'].map((s) => <option key={s}>{s}</option>)}</Select>
        <Select value={modo} onChange={(e) => { setModo(e.target.value); setLimite(100) }} className="w-48" aria-label="Modo"><option value="">Todo modo</option>{['PLACA-FAIXA', 'PLACA-FIXO', 'VALOR FIXO', 'POR KIT', 'COLABORADOR', 'SEM COBRANÇA', 'PLACA/COLABORADOR'].map((s) => <option key={s}>{s}</option>)}</Select>
        <span className="ml-auto text-[13px] text-ink-500">{int(lista.length)} itens</span>
        {podeRemover && inativos > 0 && <Button loading={remover.isPending} onClick={() => { void confirmar(`Remover do cadastro os ${inativos} item(ns) INATIVO? Eles ficam arquivados (dá para restaurar) e só os ATIVO continuam. Quem cobrou no último ciclo fica até o próximo fechar.`).then((ok) => { if (ok) { remover.mutate(); } })}}><Trash2 className="size-4" aria-hidden />Remover fora de ativo/suspenso ({int(inativos)})</Button>}
        <Button disabled={!lista.length} onClick={() => void exportarContratado(lista)}><Download className="size-4" aria-hidden />Exportar contratado</Button>
      </div>
      <Card className="overflow-hidden">
        {carregando ? <Spinner /> : !itens.length ? <Empty title="Cadastro vazio">Importe a planilha de controle (aba BASE) em “Importar”.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead><tr className="border-b border-ink-100 bg-brand-25"><th className={th}>Empresa / unidade</th><th className={th}>Contrato</th><th className={th}>Serviço</th><th className={th}>Status</th><th className={th}>Modo</th><th className={th}>Preço</th><th className={th}>Observação</th><th className={th} /></tr></thead>
              <tbody>
                {lista.slice(0, limite).map((i) => (
                  <tr key={i.id} className="border-b border-ink-100 align-top last:border-0">
                    <td className={td}>{i.empresa}<span className="block text-[11.5px] text-ink-500">{i.unidade}</span></td>
                    <td className={cn(td, 'tabular')}>{i.contrato ?? '—'}</td>
                    <td className={td}>{i.codigo_produto ?? '—'}<span className="block text-[11.5px] text-ink-500">{i.produto}</span></td>
                    <td className={td}><Badge tone={i.status === 'ATIVO' ? 'ok' : 'neutral'}>{i.status ?? 'vazio'}</Badge></td>
                    <td className={td}>{i.modo ?? '—'}{i.modo === 'PLACA-FAIXA' && i.faixa_por_unidade && <Badge tone="warn" className="ml-1" title="Exceção: esta unidade paga a própria faixa">por unidade</Badge>}{i.origem === 'profin' ? <Badge tone="brand" className="ml-1" title="Cadastrado no ProFin">ProFin</Badge> : i.editado_em && <Badge tone="neutral" className="ml-1" title="Corrigido no ProFin">corrigido</Badge>}</td>
                    <td className={cn(td, 'tabular text-[12px] text-ink-600')}>{resumoPreco(i)}</td>
                    <td className={cn(td, 'max-w-xs text-[12px] text-ink-500')}>{i.observacao ?? ''}</td>
                    <td className={cn(td, 'whitespace-nowrap text-right')}>{podeEditar && <><Button size="sm" variant="ghost" onClick={() => onEditar(i)}><Pencil className="size-3.5" aria-hidden />Corrigir</Button><Button size="sm" variant="ghost" title="Cadastrar outro serviço nesta unidade (ou outra unidade do cliente)" onClick={() => onCadastrar({ cod_empresa: i.cod_empresa, empresa: i.empresa, cod_unidade: i.cod_unidade, unidade: i.unidade, contrato: i.contrato, projeto_omie: i.projeto_omie })}><Plus className="size-3.5" aria-hidden />Serviço</Button></>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {lista.length > limite && <div className="p-3 text-center"><Button size="sm" onClick={() => setLimite((l) => l + 200)}>Mostrar mais ({int(lista.length - limite)} restantes)</Button></div>}
          </div>
        )}
      </Card>
    </div>
  )
}

function resumoPreco(i: FatItem): string {
  if (i.modo === 'VALOR FIXO') return i.valor_fixo ? brl(i.valor_fixo) : '—'
  if (i.modo === 'PLACA-FIXO') return i.placa_fixo ? `${brl(i.placa_fixo)}/placa` : '—'
  if (i.modo === 'POR KIT') return i.kit_valor ? `${i.kit_qtd ?? '?'} × ${brl(i.kit_valor)}` : '—'
  if (i.modo === 'PLACA-FAIXA') {
    const f = [[i.fx1_qtd, i.fx1_valor], [i.fx2_qtd, i.fx2_valor], [i.fx3_qtd, i.fx3_valor], [i.fx4_qtd, i.fx4_valor], [i.fx5_qtd, i.fx5_valor]].filter(([q, v]) => q != null && v != null)
    return f.length ? f.map(([q, v], k) => (k === 0 && !i.faixa1_por_placa ? `até ${q}: ${brl(v as number)}` : `até ${q}: ${brl(v as number)}/pl`)).join(' · ') : i.placa_fixo ? `${brl(i.placa_fixo)}/placa (sem faixas)` : '—'
  }
  return '—'
}

// ── Exportação ──────────────────────────────────────────────────────────────
/** O que cada cliente contratou e por qual valor (itens filtrados do cadastro). */
async function exportarContratado(itens: FatItem[]) {
  await exportarXlsxAbas('profin-contratado', [aba('Contratado', itens, [
    { titulo: 'Empresa', valor: (i) => i.empresa, largura: 30 }, { titulo: 'Cód. empresa', valor: (i) => i.cod_empresa }, { titulo: 'Unidade', valor: (i) => i.unidade, largura: 26 }, { titulo: 'Cód. unidade', valor: (i) => i.cod_unidade },
    { titulo: 'Contrato', valor: (i) => i.contrato }, { titulo: 'Tipo Omie', valor: (i) => i.projeto_omie }, { titulo: 'Status', valor: (i) => i.status }, { titulo: 'Serviço', valor: (i) => i.codigo_produto }, { titulo: 'Nome do serviço', valor: (i) => i.produto, largura: 28 },
    { titulo: 'Modo', valor: (i) => i.modo }, { titulo: 'Preço', valor: (i) => resumoPreco(i), largura: 40 }, { titulo: 'Soma placas', valor: (i) => (i.soma_grupo ? 'sim' : '') },
    { titulo: 'Desconto', valor: (i) => (i.desconto_pct == null ? '' : `${Math.round(i.desconto_pct * 10000) / 100}%`) }, { titulo: 'Início da cobrança', valor: (i) => i.inicio_cobranca }, { titulo: 'Origem', valor: (i) => (i.origem === 'profin' ? 'ProFin' : 'planilha') }, { titulo: 'Observação', valor: (i) => i.observacao, largura: 40 },
  ])])
}

// ── Mudanças do cadastro desde o cálculo do mês anterior ────────────────────
function MudancasCadastro({ competencia }: { competencia: string }) {
  const m = useFatMudancas(competencia, true)
  const [tipo, setTipo] = useState<'todos' | 'novo' | 'alterado' | 'status'>('todos')
  const [busca, setBusca] = useState('')
  const [limite, setLimite] = useState(150)
  const L = useMemo(() => {
    const q = busca.trim().toLowerCase()
    return (m.data ?? []).filter((x) => (tipo === 'todos' || (tipo === 'status' ? !!x.mudancas?.status : x.tipo === tipo))
      && (!q || (x.empresa ?? '').toLowerCase().includes(q) || (x.unidade ?? '').toLowerCase().includes(q) || (x.contrato ?? '').toLowerCase().includes(q) || (x.codigo_produto ?? '').toLowerCase().includes(q)))
  }, [m.data, tipo, busca])
  if (m.error) return <ErrorState error={m.error} retry={() => void m.refetch()} />
  const todos = m.data ?? []
  const contar = (f: (x: FatMudanca) => boolean) => todos.filter(f).length
  return (
    <div className="space-y-3">
      <p className="text-[12.5px] text-ink-500">Itens novos e alterações do cadastro (status, preço, faixa, modo, desconto) desde o cálculo do mês anterior, vindos da importação da planilha ou feitos no ProFin. É o que mudou no contratado antes da conferência de {competenciaLabel(competencia)}.</p>
      <div className="flex flex-wrap items-center gap-2">
        <Segmented<'todos' | 'novo' | 'alterado' | 'status'> ariaLabel="Tipo" value={tipo} onChange={(v) => { setTipo(v); setLimite(150) }}
          options={[{ value: 'todos', label: `Todas (${int(todos.length)})` }, { value: 'novo', label: `Itens novos (${int(contar((x) => x.tipo === 'novo'))})` }, { value: 'alterado', label: `Alterados (${int(contar((x) => x.tipo === 'alterado'))})` }, { value: 'status', label: `Mudou o status (${int(contar((x) => !!x.mudancas?.status))})` }]} />
        <div className="relative"><Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-ink-400" aria-hidden /><Input value={busca} onChange={(e) => { setBusca(e.target.value); setLimite(150) }} placeholder="Empresa, unidade, contrato ou serviço" className="w-72 pl-8" aria-label="Buscar" /></div>
        <span className="ml-auto text-[13px] text-ink-500">{int(L.length)} mudanças</span>
        <Button disabled={!L.length} onClick={() => void exportarMudancas(L, competencia)}><Download className="size-4" aria-hidden />Exportar Excel</Button>
      </div>
      <Card className="overflow-hidden">
        {m.isLoading ? <Spinner /> : !L.length ? <Empty title="Nenhuma mudança neste filtro">Importe a BASE do mês para ver o que mudou no cadastro desde o cálculo anterior.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead><tr className="border-b border-ink-100 bg-brand-25"><th className={th}>Quando</th><th className={th}>Mudança</th><th className={th}>Empresa / unidade</th><th className={th}>Contrato</th><th className={th}>Serviço</th><th className={th}>O que mudou</th></tr></thead>
              <tbody>
                {L.slice(0, limite).map((x, k) => (
                  <tr key={`${x.em}|${x.contrato}|${x.codigo_produto}|${k}`} className="border-b border-ink-100 align-top last:border-0">
                    <td className={cn(td, 'whitespace-nowrap')}>{dateBR(x.em)}<span className="block text-[11.5px] text-ink-500">{x.origem === 'profin' ? 'ProFin' : 'importação'}</span></td>
                    <td className={td}><Badge tone={x.tipo === 'novo' ? 'ok' : 'brand'}>{x.tipo === 'novo' ? 'Item novo' : 'Alterado'}</Badge></td>
                    <td className={td}>{x.empresa}<span className="block text-[11.5px] text-ink-500">{x.unidade}</span></td>
                    <td className={cn(td, 'tabular')}>{x.contrato ?? '—'}</td>
                    <td className={td}>{x.codigo_produto ?? '—'}<span className="block text-[11.5px] text-ink-500">{x.produto}</span></td>
                    <td className={cn(td, 'text-[12.5px]')}>{x.tipo === 'novo' ? <span className="text-ink-600">Status {x.status ?? 'vazio'}</span>
                      : <ul>{Object.entries(x.mudancas ?? {}).map(([c, v]) => <li key={c}>{rotulo(c)}: {mostra(c, v.de)} → <b>{mostra(c, v.para)}</b></li>)}</ul>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {L.length > limite && <div className="p-3 text-center"><Button size="sm" onClick={() => setLimite((l) => l + 300)}>Mostrar mais ({int(L.length - limite)} restantes)</Button></div>}
          </div>
        )}
      </Card>
    </div>
  )
}

async function exportarMudancas(L: FatMudanca[], competencia: string) {
  await exportarXlsxAbas(`profin-mudancas-cadastro-${competencia.slice(0, 7)}`, [aba('Mudanças', L, [
    { titulo: 'Quando', valor: (x: FatMudanca) => x.em.slice(0, 10) }, { titulo: 'Origem', valor: (x: FatMudanca) => (x.origem === 'profin' ? 'ProFin' : 'importação') }, { titulo: 'Mudança', valor: (x: FatMudanca) => (x.tipo === 'novo' ? 'Item novo' : 'Alterado') },
    { titulo: 'Empresa', valor: (x: FatMudanca) => x.empresa, largura: 30 }, { titulo: 'Unidade', valor: (x: FatMudanca) => x.unidade, largura: 26 }, { titulo: 'Contrato', valor: (x: FatMudanca) => x.contrato },
    { titulo: 'Serviço', valor: (x: FatMudanca) => x.codigo_produto }, { titulo: 'Nome do serviço', valor: (x: FatMudanca) => x.produto, largura: 28 }, { titulo: 'Status atual', valor: (x: FatMudanca) => x.status },
    { titulo: 'O que mudou', valor: (x: FatMudanca) => (x.mudancas ? Object.entries(x.mudancas).map(([c, v]) => `${rotulo(c)}: ${mostra(c, v.de)} → ${mostra(c, v.para)}`).join(' · ') : ''), largura: 60 },
  ])])
}

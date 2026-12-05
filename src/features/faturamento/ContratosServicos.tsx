import { Fragment, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronUp, Download, Info, Lock, Pencil, Plus, Search, Trash2, Users } from 'lucide-react'
import { atualizarServicoContrato, calcularFaturamento, definirAndamento, resolverContrato, desvincularEmpresaDoContrato, registrarImplantacaoDoMes, aplicarServicosContrato, useServicosDoModelo, usePerguntaImplantacao, useImplantacoesMes, useMovimentacoesPendentes, revisarMovimentacoes, ROTULO_MOVIMENTACAO, converterKits, definirProjetoContrato, revisarVinculosEmMassa, type AlertaVinculo, excluirItens, responderImplantacao, TIPOS_PROJETO, useFatContratoProjeto, useFatLinhas, useFatVinculos, useFatAndamento, useFatNuncaFaturaram, useFatContratoServicos, useFatContratoTotais, useFatContratoUnidades, useFatContratos, useFatContratosOmie, type FaixaModo, type FatAndamentoLinha, type FatContrato, type FatContratoNuncaFaturou, type FatContratoServico, type FatContratoTotal, type FatItem, type FatVinculo, recalcular } from '@/data/faturamentoCalc'
import { Badge, Button, Card, Empty, ErrorState, Field, Input, MenuBotao, Modal, Segmented, Select, Spinner, Stat, td, th } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { getClient } from '@/data/client'
import { brl, cn, int } from '@/lib/format'
import { aba, exportarXlsxAbas } from '@/lib/exportXlsx'
import { usePersistentState } from '@/lib/usePersistentState'
import { SelecionarUnidadesDoContrato } from './VincularUnidades'
import { PrecoPorModo } from './PrecoPorModo'
import { CampoServico, useCatalogoServicos } from './CampoServico'
import { LinhasContrato } from './LinhasContrato'
import { ALERTA_VINCULO, BadgesVinculo, ligacoesRelevantes, VinculosDoContrato } from './VinculosDoContrato'
import { AdicionarServico, ServicoUnidades } from './ServicoUnidades'
import { KitsContrato, kitsPorUnidade, resumoKits } from './KitsContrato'
import { ComoNoOmie } from './ComoNoOmie'
import { ImplantacaoDoMes } from './ImplantacaoDoMes'
import { DesvincularUnidade } from './DesvincularUnidade'
import { ServicosDaUnidade } from './ServicosDaUnidade'
import { CancelarServicoModal, type AlvoCancelamento } from '../contratos/CancelarServico'
import { CardConferenciaValidacao, CardValidacaoContrato } from './ValidarContrato'
import { useContratosLista, aplicarServicosContrato as aplicarTodosServicos } from '@/data/contratosCad'
import { useValidacoes, type ValidacaoContrato } from '@/data/validacaoContrato'
import { Ordem } from './UnidadesEmpresas'
import { rotaContrato } from '@/lib/rotas'
import { invalidarFaturamento } from '@/data/invalidar'
import { confirmar } from '@/components/Dialogo'

const MODOS = ['PLACA-FAIXA', 'PLACA-FIXO', 'VALOR FIXO', 'POR KIT', 'COLABORADOR', 'SEM COBRANÇA']
const NUM = ['valor_fixo', 'placa_fixo', 'kit_valor', 'kit_qtd', 'fx1_qtd', 'fx1_valor', 'fx2_qtd', 'fx2_valor', 'fx3_qtd', 'fx3_valor', 'fx4_qtd', 'fx4_valor', 'fx5_qtd', 'fx5_valor'] as const
const num = (s: string) => { const t = s.trim().replace(',', '.'); if (t === '') return null; const n = Number(t); return Number.isFinite(n) ? n : null }
const texto = (v: unknown) => (v == null ? '' : String(v))
const dif = (n: number) => `${n > 0 ? '+' : ''}${brl(n)}`

export type Visao = 'todos' | 'alterados' | 'manual' | 'nunca' | 'vinculos' | 'suspensos' | 'cancelados' | 'movimentacao' | 'semitens'
export type Checklist = '' | 'falta_conferir' | 'falta_lancar' | 'incompletos' | 'completos'
type Coluna = 'cliente' | 'contrato' | 'etapa' | 'unidades' | 'placas' | 'servicos' | 'valor' | 'diferenca' | 'checklist'
/** Pedido de filtro vindo de fora da aba (passo a passo, painéis): cada novo `n` reaplica os filtros. */
export interface FocoContratos { n: number; visao?: Visao; etapa?: string; check?: Checklist; busca?: string; abrir?: string }

const COLUNAS: Array<[Coluna, string]> = [['cliente', 'Cliente'], ['contrato', 'Contrato'], ['etapa', 'Etapa'], ['unidades', 'Unidades'], ['placas', 'Placas'], ['servicos', 'Serviços'], ['valor', 'Valor calculado'], ['diferenca', 'Diferença'], ['checklist', 'Resolvido']]

/** Resumo do preço de um serviço do contrato (o preço vive no item de referência do serviço). */
/** Placas adicionais de um serviço por faixa: as que passam do limite da primeira faixa (FX1). Os demais modos não têm. */
function placasAdicionais(x: { modo: string | null; placas: number; preco: Record<string, unknown> | null }): number | null {
  if (x.modo !== 'PLACA-FAIXA') return null
  const fx1 = x.preco?.fx1_qtd
  return typeof fx1 === 'number' ? Math.max(0, x.placas - fx1) : null
}

function resumoPreco(modo: string | null, p: Record<string, unknown>): string {
  const n = (k: string) => (typeof p[k] === 'number' ? (p[k] as number) : null)
  if (modo === 'VALOR FIXO') return n('valor_fixo') ? brl(n('valor_fixo') as number) : '—'
  if (modo === 'PLACA-FIXO') return n('placa_fixo') ? `${brl(n('placa_fixo') as number)}/placa` : '—'
  if (modo === 'POR KIT') return n('kit_valor') ? `${n('kit_qtd') ?? '?'} × ${brl(n('kit_valor') as number)}` : '—'
  if (modo === 'PLACA-FAIXA') {
    const f = [1, 2, 3, 4, 5].map((k) => [n(`fx${k}_qtd`), n(`fx${k}_valor`)] as const).filter(([q, v]) => q != null && v != null)
    return f.length ? f.map(([q, v], k) => (k === 0 && !p.faixa1_por_placa ? `até ${q}: ${brl(v as number)}` : `até ${q}: ${brl(v as number)}/pl`)).join(' · ') : n('placa_fixo') ? `${brl(n('placa_fixo') as number)}/placa (sem faixas)` : '—'
  }
  return '—'
}

/**
 * Um contrato por linha: unidades, placas somadas, serviços, valor e se já foi resolvido (botão “Resolver o mês”; a linha fica verde quando resolvido).
 * Dentro dele, um serviço por linha, alterado de uma vez para todas as unidades.
 */
export function ContratosServicos({ competencia, podeEditar, itemPorId, onEditar, foco }: { competencia: string; podeEditar: boolean; itemPorId: Map<number, FatItem>; onEditar: (i: FatItem) => void; foco?: FocoContratos }) {
  const qc = useQueryClient()
  const toast = useToast()
  const totais = useFatContratoTotais(competencia)
  const contratos = useFatContratos(competencia)
  const andamento = useFatAndamento(competencia)
  // contratos suspensos precisam ser validados no mês; contrato em retenção fica com o faturamento pendente
  const listaContratos = useContratosLista()
  const validacoes = useValidacoes(competencia)
  const situacaoDe = useMemo(() => new Map((listaContratos.data ?? []).map((x) => [x.numero, x.situacao] as const)), [listaContratos.data])
  const validacaoDe = useMemo(() => new Map((validacoes.data ?? []).map((v) => [v.contrato, v] as const)), [validacoes.data])
  const etiquetaValidacao = (contrato: string) => {
    const v = validacaoDe.get(contrato); const s = situacaoDe.get(contrato)
    if (porVinc.get(contrato)?.alertas.includes('concessao_nao_aplicada')) return <Badge tone="warn" className="ml-1.5" title="Concessão de desconto aprovada ainda não aplicada nos módulos: faturamento pendente (não dá para lançar)">Desconto pendente</Badge>
    if (v?.resultado === 'pendente') return <Badge tone="warn" className="ml-1.5" title={`Em retenção: etapa “${v.etapa}”. Valores atualizados; faturamento pendente.`}>Pendente · retenção</Badge>
    if (v?.resultado === 'nao_fatura' && v.em_cancelamento) return <Badge tone="neutral" className="ml-1.5" title={`Cancelamento confirmado (etapa “${v.etapa}”): não fatura neste nem nos próximos períodos e fica fora da conferência`}>Cancelamento confirmado</Badge>
    if (v?.resultado === 'nao_fatura') return <Badge tone="neutral" className="ml-1.5" title={v.etapa ? `Cancelamento na etapa “${v.etapa}”` : v.nota ?? undefined}>Não irá faturar</Badge>
    if (s === 'Suspenso' && !v) return <Badge tone="warn" className="ml-1.5" title="Contrato suspenso: valide se vai faturar ou não">Suspenso: validar</Badge>
    if (s === 'Suspenso') return <Badge tone="brand" className="ml-1.5" title="Suspenso e validado neste mês">Suspenso · validado</Badge>
    return null
  }
  const nunca = useFatNuncaFaturaram(competencia)
  const vinculos = useFatVinculos(competencia)
  // seleção em massa: ignorar / justificar / reabrir os alertas de vínculo dos contratos marcados
  const [sel, setSel] = useState<Set<string>>(new Set())
  const [alertaMassa, setAlertaMassa] = useState<'' | AlertaVinculo>('')
  const [justificando, setJustificando] = useState(false)
  const [notaMassa, setNotaMassa] = useState('')
  const revisaMassa = useMutation({
    mutationFn: (a: { status: 'justificado' | 'ignorado' | null; nota: string | null }) => revisarVinculosEmMassa(competencia, [...sel], alertaMassa ? [alertaMassa] : null, a.status, a.nota),
    onSuccess: async (r, a) => {
      await invalidarFaturamento(qc)
      toast(`${a.status === 'ignorado' ? 'Ignorado' : a.status === 'justificado' ? 'Justificado' : 'Reaberto'}: ${int(r.alertas)} alerta(s) em ${int(r.contratos)} contrato(s)`)
      setJustificando(false); setNotaMassa(''); setSel(new Set())
    },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  // marcar vários contratos como revisados (conferidos) de uma vez; contrato com desconto em vigor pede uma única confirmação para todos
  const revisaVarios = useMutation({
    mutationFn: async (contratos: string[]) => {
      let feitos = 0; const comDesconto: string[] = []; const falhas: Array<{ contrato: string; erro: string }> = []
      for (const c of contratos) {
        try { await resolverContrato(competencia, c, false, null); feitos += 1 }
        catch (e) { const msg = e instanceof Error ? e.message : String(e); if (/desconto em vigor/i.test(msg)) comDesconto.push(c); else falhas.push({ contrato: c, erro: msg }) }
      }
      let pulados = comDesconto.length
      if (comDesconto.length && await confirmar(`${comDesconto.length} contrato(s) têm desconto em vigor (${comDesconto.slice(0, 6).join(', ')}${comDesconto.length > 6 ? '…' : ''}). Confirma que o desconto foi revisado em todos eles?`)) {
        pulados = 0
        for (const c of comDesconto) { try { await resolverContrato(competencia, c, true, null); feitos += 1 } catch (e) { falhas.push({ contrato: c, erro: e instanceof Error ? e.message : String(e) }) } }
      }
      return { feitos, pulados, falhas }
    },
    onSuccess: async (r) => {
      await invalidarFaturamento(qc)
      toast(`${int(r.feitos)} contrato(s) marcado(s) como revisado(s)${r.pulados ? ` · ${int(r.pulados)} com desconto em vigor ficaram de fora` : ''}${r.falhas.length ? ` · ${int(r.falhas.length)} não deu (ex.: ${r.falhas[0].contrato}: ${r.falhas[0].erro})` : ''}`, r.falhas.length ? 'error' : undefined)
      setSel(new Set())
    },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível marcar como revisados', 'error'),
  })
  const porVinc = useMemo(() => new Map((vinculos.data ?? []).map((x) => [x.contrato, x] as const)), [vinculos.data])
  const porNunca = useMemo(() => new Map((nunca.data ?? []).map((n) => [n.contrato, n] as const)), [nunca.data])
  const omie = useFatContratosOmie()
  // filtros e ordem ficam salvos no navegador: a página volta como foi deixada
  const [busca, setBusca] = usePersistentState('profin:fat:contratos:busca', '')
  const [etapa, setEtapa] = usePersistentState('profin:fat:contratos:etapa', '')
  const [servicosSel, setServicosSel] = usePersistentState('profin:fat:contratos:servicos', '')
  const [aceitaOutros, setAceitaOutros] = usePersistentState('profin:fat:contratos:servicos-outros', '')
  const [escolhendo, setEscolhendo] = useState(false)
  const aplicaMassa = useMutation({
    mutationFn: async (contratos: string[]) => { let n = 0; for (const c of contratos) { const r = await aplicarTodosServicos(c); n += r.itens_criados } await calcularFaturamento(competencia); return n },
    onSuccess: async (n) => { await invalidarFaturamento(qc); toast(n ? `${int(n)} item(ns) criado(s) nas unidades. Faturamento recalculado.` : 'Nada a aplicar: as unidades já têm os itens.') },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível aplicar os serviços', 'error'),
  })
  const [buscaServico, setBuscaServico] = useState('')
  const [revisao, setRevisao] = usePersistentState<'' | 'revisados' | 'pendentes'>('profin:fat:contratos:revisao', '', (v) => v === '' || v === 'revisados' || v === 'pendentes')
  const [escopo, setEscopo] = usePersistentState<'ativos' | 'todos'>('profin:fat:contratos:escopo', 'ativos', (v) => v === 'ativos' || v === 'todos')
  const [visao, setVisao] = usePersistentState<Visao>('profin:fat:contratos:visao', 'todos', (v) => v === 'todos' || v === 'alterados' || v === 'manual' || v === 'nunca' || v === 'vinculos' || v === 'movimentacao' || v === 'semitens')
  const [col, setCol] = usePersistentState<Coluna>('profin:fat:contratos:col', 'contrato', (v) => COLUNAS.some(([c]) => c === v))
  const [dir, setDir] = usePersistentState<'asc' | 'desc'>('profin:fat:contratos:dir', 'asc', (v) => v === 'asc' || v === 'desc')
  const [aberto, setAberto] = useState<string | null>(null)
  const abre = (contrato: string, aberta: boolean) => { setAberto(aberta ? null : contrato); if (!aberta) setTimeout(() => document.getElementById(`ct-${contrato}`)?.scrollIntoView({ block: 'start', behavior: 'smooth' }), 60) }
  const [limite, setLimite] = useState(100)

  useEffect(() => {
    if (!foco?.n) return
    setVisao(foco.visao ?? 'todos'); setEtapa(foco.etapa ?? ''); setRevisao(foco.check === 'completos' ? 'revisados' : foco.check === 'incompletos' || foco.check === 'falta_conferir' ? 'pendentes' : ''); setServicosSel(''); setBusca(foco.busca ?? ''); setEscopo(foco.busca ? 'todos' : 'ativos'); setLimite(100); setAberto(foco.abrir ?? null)
  }, [foco])

  const porContrato = useMemo(() => new Map((contratos.data ?? []).map((c) => [c.contrato, c] as const)), [contratos.data])
  const clienteOmie = useMemo(() => new Map((omie.data ?? []).map((k) => [k.numero, k.cliente] as const)), [omie.data])
  const porAndamento = useMemo(() => new Map((andamento.data ?? []).map((a) => [a.contrato, a] as const)), [andamento.data])
  const nomeDe = (contrato: string) => porContrato.get(contrato)?.cliente ?? clienteOmie.get(contrato) ?? ''

  const completo = (a?: FatAndamentoLinha) => !!a?.conferido   // resolvido pelo botão “Resolver o mês”
  const implMes = useImplantacoesMes(competencia).data
  const movs = useMovimentacoesPendentes().data
  const modelo = useServicosDoModelo().data
  const implDe = (contrato: string) => implMes?.get(contrato) ?? 0
  // serviços do cadastro (itens ativos ou suspensos) e os contratos que têm cada um: base do filtro por serviço
  const servicosCad = useMemo(() => {
    const m = new Map<string, { produto: string | null; contratos: Set<string> }>()
    for (const i of itemPorId.values()) {
      if (!i.contrato || !i.codigo_produto || (i.status !== 'ATIVO' && i.status !== 'SUSPENSO')) continue
      const x = m.get(i.codigo_produto) ?? { produto: i.produto, contratos: new Set<string>() }
      x.contratos.add(i.contrato); if (!x.produto) x.produto = i.produto; m.set(i.codigo_produto, x)
    }
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [itemPorId])
  const selSet = useMemo(() => new Set(servicosSel.split(',').filter(Boolean)), [servicosSel])
  // serviço cadastrado no contrato que ainda não tem item em nenhuma unidade vinculada (só vale para contrato que já tem unidades)
  const faltaItens = (t: FatContratoTotal): string[] => (t.unidades > 0 ? [...(modelo?.get(t.contrato) ?? [])].filter((c) => c !== 'IMPLANTACAO' && !servicosDoContrato.get(t.contrato)?.has(c)).sort() : [])
  const alternaServico = (c: string) => { const n = new Set(selSet); if (n.has(c)) n.delete(c); else n.add(c); setServicosSel([...n].sort().join(',')); setLimite(100) }
  // serviços de cada contrato (itens ativos ou suspensos)
  const servicosDoContrato = useMemo(() => {
    const m = new Map<string, Set<string>>()
    for (const [c, x] of servicosCad) for (const k of x.contratos) { const y = m.get(k) ?? new Set<string>(); y.add(c); m.set(k, y) }
    return m
  }, [servicosCad])
  const listaSel = useMemo(() => [...selSet].sort(), [selSet])
  const linhasServico = useQuery({
    queryKey: ['fat', 'servico-linhas', competencia, servicosSel],
    queryFn: async () => (await getClient()).select<{ contrato: string; cobra: boolean; valor_final: number | null; placas: number | null }>('vw_fat_linhas', { columns: 'contrato,cobra,valor_final,placas', eq: { competencia }, in: { codigo_produto: listaSel } }),
    enabled: listaSel.length > 0, staleTime: 30_000,
  })
  const lista = useMemo(() => {
    const q = busca.trim().toLowerCase()
    const valor = (x: { t: FatContratoTotal; c?: FatContrato; a?: FatAndamentoLinha }): string | number => {
      switch (col) {
        case 'cliente': return nomeDe(x.t.contrato).toLowerCase()
        case 'contrato': return x.t.contrato
        case 'etapa': return x.c?.etapa ?? ''
        case 'unidades': return x.t.unidades
        case 'placas': return x.t.placas
        case 'servicos': return x.t.servicos
        case 'valor': return x.c?.valor_novo ?? 0
        case 'diferenca': return x.c?.diferenca_referencia ?? 0
        case 'checklist': return x.a?.conferido ? 1 : 0
      }
    }
    return (totais.data ?? [])
      .map((t) => ({ t, c: porContrato.get(t.contrato), a: porAndamento.get(t.contrato) }))
      .filter(({ t, c, a }) => {
        if (selSet.size) {
          const tem = servicosDoContrato.get(t.contrato)
          if (!tem || ![...tem].some((x) => selSet.has(x))) return false          // precisa ter ao menos um dos serviços escolhidos
          if (!aceitaOutros && [...tem].some((x) => !selSet.has(x))) return false // e nenhum serviço que não foi escolhido
        }
        if (revisao === 'revisados' && !completo(a)) return false
        if (revisao === 'pendentes' && completo(a)) return false
        // “Com divergência nos vínculos” lista todo contrato com alerta (é o número do passo 11 do Cálculo), mesmo sem item ativo ou com cancelamento confirmado
        if (escopo === 'ativos' && visao !== 'vinculos' && t.itens_ativos + t.itens_suspensos === 0) return false
        if (visao === 'nunca' && !(porNunca.has(t.contrato) && porNunca.get(t.contrato)?.implantacao == null)) return false
        if (etapa && c?.etapa !== etapa) return false
        if (visao === 'vinculos' && !porVinc.get(t.contrato)?.alertas.length) return false
        if (visao === 'movimentacao' && !movs?.has(t.contrato)) return false
        if (visao === 'semitens' && !faltaItens(t).length) return false
        if (visao === 'suspensos' && !(situacaoDe.get(t.contrato) === 'Suspenso' && !validacaoDe.has(t.contrato))) return false
        // suspenso confirmado como cancelado: conferido neste e nos próximos períodos, fora da lista (só aparece no filtro “Cancelamento confirmado”)
        const vc = validacaoDe.get(t.contrato); const cancelConfirmado = vc?.resultado === 'nao_fatura' && vc.em_cancelamento
        if (visao !== 'vinculos' && (visao === 'cancelados' ? !cancelConfirmado : cancelConfirmado)) return false
        if (visao !== 'todos' && visao !== 'nunca' && visao !== 'vinculos' && visao !== 'movimentacao' && visao !== 'semitens') {
          if (c?.anual && !c.anual_fatura_no_mes) return false   // contrato anual fora do mês de faturamento não entra na conferência mensal
          const alterado = !!c && (c.qtd_alteradas > 0 || Math.abs(c.diferenca_referencia) > 0.5 || c.pendentes_manuais > 0)
          if (visao === 'alterados' && !alterado) return false
          if (visao === 'manual' && !(c && c.pendentes_manuais > 0)) return false
        }
        const dig = q.replace(/\D/g, '')
        return !q || t.contrato.toLowerCase().includes(q) || nomeDe(t.contrato).toLowerCase().includes(q) || (dig.length >= 6 && (porContrato.get(t.contrato)?.cnpj ?? '').includes(dig))
      })
      .sort((x, y) => {
        const a = valor(x); const b = valor(y)
        const r = typeof a === 'number' ? a - (b as number) : String(a).localeCompare(String(b), 'pt-BR', { numeric: true })
        return dir === 'asc' ? r : -r
      })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [totais.data, porContrato, porAndamento, porNunca, porVinc, clienteOmie, busca, etapa, revisao, selSet, aceitaOutros, servicosDoContrato, movs, modelo, escopo, visao, col, dir])

  const soma = useMemo(() => ({
    unidades: lista.reduce((s, { t }) => s + t.unidades, 0), placas: lista.reduce((s, { t }) => s + t.placas, 0),
    valor: lista.reduce((s, { c }) => s + (c?.valor_novo ?? 0), 0), servicos: lista.reduce((s, { t }) => s + t.servicos, 0),
    conferidos: lista.filter(({ a }) => a?.conferido).length, lancados: lista.filter(({ a }) => a?.faturado).length, completos: lista.filter(({ a }) => completo(a)).length,
  }), [lista])
  const servicosVisiveis = servicosCad.filter(([c, x]) => { const q = buscaServico.trim().toLowerCase(); return !q || c.toLowerCase().includes(q) || (x.produto ?? '').toLowerCase().includes(q) })
  const resumoServico = useMemo(() => {
    if (!selSet.size) return null
    const noFiltro = new Set(lista.map(({ t }) => t.contrato))
    const ls = (linhasServico.data ?? []).filter((l) => noFiltro.has(l.contrato))
    return {
      contratos: noFiltro.size, revisados: lista.filter(({ a }) => completo(a)).length,
      valor: ls.reduce((t, l) => t + (l.cobra ? Number(l.valor_final ?? 0) : 0), 0), placas: ls.reduce((t, l) => t + Number(l.placas ?? 0), 0),
      cobrando: new Set(ls.filter((l) => l.cobra && Number(l.valor_final ?? 0) > 0).map((l) => l.contrato)).size,
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selSet, lista, linhasServico.data])
  const somaImpl = lista.reduce((t, { t: x }) => t + implDe(x.contrato), 0)
  const ordena = (c: Coluna) => { if (c === col) setDir((d) => (d === 'asc' ? 'desc' : 'asc')); else { setCol(c); setDir(c === 'cliente' || c === 'contrato' || c === 'etapa' ? 'asc' : 'desc') } setLimite(100) }

  if (totais.error) return <ErrorState error={totais.error} retry={() => void totais.refetch()} />
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat label="Contratos" value={int(lista.length)} sub={`${int(soma.servicos)} serviços ativos`} />
        <Stat label="Unidades" value={int(soma.unidades)} sub="cada unidade conta uma vez por contrato" />
        <Stat label="Placas somadas" value={int(soma.placas)} tone="brand" sub="total do consolidado do mês, de todos os contratos listados" />
        <Stat label="Valor calculado" value={brl(soma.valor)} tone="ok" sub={somaImpl > 0 ? `soma dos contratos listados · mais ${brl(somaImpl)} de implantação no mês (por OS)` : 'soma dos contratos listados'} />
        <Stat label="Resolvidos" value={`${int(soma.completos)} de ${int(lista.length)}`} tone={lista.length && soma.completos === lista.length ? 'ok' : undefined} sub="pelo botão Resolver o mês" />
      </div>
      {resumoServico && (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1 rounded-lg border border-brand-200 bg-brand-25 px-3 py-2 text-[12.5px]">
          <span><b>{listaSel.slice(0, 4).join(', ')}{listaSel.length > 4 ? ` +${listaSel.length - 4}` : ''}</b>{aceitaOutros ? ' (aceita contratos com outros serviços)' : ' (só contratos sem outros serviços)'}</span>
          <span><b>{int(resumoServico.contratos)}</b> contrato(s) no filtro · <b>{int(resumoServico.revisados)}</b> revisado(s) · <b>{int(resumoServico.contratos - resumoServico.revisados)}</b> a revisar</span>
          <span>{linhasServico.isLoading ? 'calculando…' : <>valor dos serviços escolhidos no mês: <b>{brl(resumoServico.valor)}</b> em {int(resumoServico.cobrando)} contrato(s) cobrando · <b>{int(resumoServico.placas)}</b> placas/quantidades</>}</span>
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => { setServicosSel(''); setLimite(100) }}>Limpar os serviços</Button>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Segmented<'ativos' | 'todos'> ariaLabel="Contratos" value={escopo} onChange={(v) => { setEscopo(v); setLimite(100) }} options={[{ value: 'ativos', label: 'Ativos e suspensos' }, { value: 'todos', label: 'Todos os contratos' }]} />
        <Select value={visao} onChange={(e) => { setVisao(e.target.value as Visao); setLimite(100) }} className="w-52" aria-label="Mostrar"><option value="todos">Todos</option><option value="alterados">Com alteração no ciclo</option><option value="manual">Com valor manual pendente</option><option value="nunca">Nunca faturaram (consulta)</option><option value="vinculos">Com divergência nos vínculos</option><option value="movimentacao">Com movimentação a revisar</option><option value="semitens">Com serviço sem itens nas unidades</option><option value="suspensos">Suspensos a validar</option><option value="cancelados">Cancelamento confirmado (fora da conferência)</option></Select>
        <Button onClick={() => setEscolhendo(true)} title="Escolha os serviços do filtro: contrato que tiver um serviço que não foi escolhido não entra na lista">{selSet.size ? `Serviços: ${int(selSet.size)} escolhido(s)` : 'Serviços: todos'}</Button>
        <Select value={revisao} onChange={(e) => { setRevisao(e.target.value as '' | 'revisados' | 'pendentes'); setLimite(100) }} className="w-48" aria-label="Revisão" title="Revisado = contrato conferido (linha verde, Resolvido)"><option value="">Revisados e pendentes</option><option value="revisados">Só os revisados</option><option value="pendentes">Só os não revisados</option></Select>
        <Select value={etapa} onChange={(e) => { setEtapa(e.target.value); setLimite(100) }} className="w-44" aria-label="Etapa"><option value="">Todas as etapas</option>{['Constantes', 'Validação', 'Variáveis', 'Pré-notas', 'Cartão de Crédito', 'Sem projeto'].map((e) => <option key={e}>{e}</option>)}</Select>
        <div className="relative"><Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-ink-400" aria-hidden /><Input value={busca} onChange={(e) => { setBusca(e.target.value); setLimite(100) }} placeholder="Cliente ou contrato" className="w-56 pl-8" aria-label="Buscar" /></div>
        <div className="flex items-center gap-1">
          <Select value={col} onChange={(e) => { setCol(e.target.value as Coluna); setLimite(100) }} className="w-40" aria-label="Ordenar por">{COLUNAS.map(([c, r]) => <option key={c} value={c}>Ordenar: {r}</option>)}</Select>
          <Button onClick={() => setDir((d) => (d === 'asc' ? 'desc' : 'asc'))} aria-label={dir === 'asc' ? 'Ordem crescente' : 'Ordem decrescente'} title="Alternar entre crescente e decrescente">
            {dir === 'asc' ? <ArrowUp className="size-4" aria-hidden /> : <ArrowDown className="size-4" aria-hidden />}{dir === 'asc' ? 'Crescente' : 'Decrescente'}
          </Button>
        </div>
        <span className="ml-auto text-[13px] text-ink-500">{int(lista.length)} contratos</span>
        <Button disabled={!lista.length} onClick={() => void exportar(lista, competencia)}><Download className="size-4" aria-hidden />Exportar Excel</Button>
      </div>
      {podeEditar && (sel.size > 0 || visao === 'vinculos') && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-brand-200 bg-brand-25 p-2.5 text-[12.5px]">
          <b>{int(sel.size)}</b> contrato(s) selecionado(s)
          <Button size="sm" onClick={() => setSel(new Set(lista.map(({ t }) => t.contrato)))}>Selecionar os {int(lista.length)} da lista</Button>
          {sel.size > 0 && <Button size="sm" variant="ghost" onClick={() => setSel(new Set())}>Limpar</Button>}
          <Button size="sm" variant="primary" motivo="Marque ao menos um contrato" disabled={!sel.size} loading={revisaVarios.isPending} title="Marca como revisados (conferidos) os contratos selecionados neste mês, igual ao botão de cada contrato" onClick={() => { const pend = [...sel].filter((c) => !porAndamento.get(c)?.conferido); if (!pend.length) { toast('Os contratos selecionados já estão revisados.'); return } void confirmar(`Marcar como revisados ${pend.length} contrato(s) neste mês? O valor calculado de cada um fica como está.`).then((ok) => { if (ok) { revisaVarios.mutate(pend); } })}}>Marcar como revisados</Button>
          <Button size="sm" motivo="Marque ao menos um contrato" disabled={!sel.size} loading={aplicaMassa.isPending} onClick={() => { void confirmar(`Aplicar os serviços cadastrados no contrato às unidades vinculadas, em ${sel.size} contrato(s)? Cria os itens que faltam (os que já existem não mudam) e recalcula o mês.`).then((ok) => { if (ok) { aplicaMassa.mutate([...sel]); } })}} title="Cria nas unidades vinculadas os serviços do contrato que ainda não têm itens">Aplicar serviços às unidades</Button>
          <span className="ml-2 text-ink-600">Alertas de vínculo:</span>
          <Select value={alertaMassa} onChange={(e) => setAlertaMassa(e.target.value as '' | AlertaVinculo)} className="w-56" aria-label="Alerta de vínculo"><option value="">Todos os pendentes</option>{(Object.keys(ALERTA_VINCULO) as AlertaVinculo[]).map((a) => <option key={a} value={a}>{ALERTA_VINCULO[a].rotulo}</option>)}</Select>
          <MenuBotao rotulo="Ações nos alertas" itens={[
            { rotulo: 'Ignorar', descricao: 'Ignora os alertas de vínculo dos contratos marcados', desabilitado: !sel.size || revisaMassa.isPending, onClick: () => { void confirmar(`Ignorar ${alertaMassa ? ALERTA_VINCULO[alertaMassa].rotulo : 'todos os alertas pendentes'} em ${sel.size} contrato(s)?`).then((ok) => { if (ok) { revisaMassa.mutate({ status: 'ignorado', nota: null }); } })} },
            { rotulo: 'Justificar…', descricao: 'Registra uma justificativa para os alertas dos contratos marcados', desabilitado: !sel.size, onClick: () => setJustificando(true) },
            { rotulo: 'Reabrir', descricao: 'Reabre os alertas já justificados ou ignorados', desabilitado: !sel.size || revisaMassa.isPending, onClick: () => { void confirmar(`Reabrir ${alertaMassa ? ALERTA_VINCULO[alertaMassa].rotulo : 'todos os alertas já justificados ou ignorados'} em ${sel.size} contrato(s)?`).then((ok) => { if (ok) { revisaMassa.mutate({ status: null, nota: null }); } })} },
          ]} />
        </div>
      )}
      {escolhendo && (
        <Modal open onClose={() => setEscolhendo(false)} size="md" title="Serviços do filtro" footer={<><Button variant="ghost" onClick={() => { setServicosSel(''); setLimite(100) }}>Limpar</Button><Button variant="primary" onClick={() => setEscolhendo(false)}>Fechar</Button></>}>
          <div className="space-y-3 text-[13px]">
            <p className="text-ink-600">Marque os serviços do filtro. Por padrão, <b>contrato que tiver qualquer serviço que não foi marcado não entra</b> na lista; ele precisa ter ao menos um dos marcados. Sem nenhum marcado, a lista traz todos os contratos.</p>
            <label className="flex items-center gap-2"><input type="checkbox" checked={!!aceitaOutros} onChange={(e) => { setAceitaOutros(e.target.checked ? '1' : ''); setLimite(100) }} />Aceitar contratos que também têm outros serviços (basta ter um dos marcados)</label>
            <div className="flex items-center gap-2">
              <Input value={buscaServico} onChange={(e) => setBuscaServico(e.target.value)} placeholder="Buscar serviço (código ou nome)" aria-label="Buscar serviço" />
              <Button size="sm" onClick={() => { const n = new Set(selSet); for (const [c] of servicosVisiveis) n.add(c); setServicosSel([...n].sort().join(',')); setLimite(100) }}>Marcar os da busca</Button>
            </div>
            <ul className="max-h-80 space-y-0.5 overflow-y-auto rounded-lg border border-ink-100 p-1">
              {servicosVisiveis.map(([c, x]) => (
                <li key={c}><label className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 hover:bg-ink-50"><input type="checkbox" checked={selSet.has(c)} onChange={() => alternaServico(c)} /><span className="font-medium">{c}</span><span className="min-w-0 flex-1 truncate text-ink-600">{x.produto ?? 'sem nome'}</span><span className="tabular text-ink-500">{int(x.contratos.size)}</span></label></li>
              ))}
              {!servicosVisiveis.length && <li className="px-2 py-3 text-center text-ink-500">Nenhum serviço encontrado.</li>}
            </ul>
          </div>
        </Modal>
      )}
      {justificando && (
        <Modal open onClose={() => setJustificando(false)} size="md" title={`Justificar ${alertaMassa ? ALERTA_VINCULO[alertaMassa].rotulo : 'os alertas pendentes'} em ${sel.size} contrato(s)`}
          footer={<><Button onClick={() => setJustificando(false)}>Cancelar</Button><Button variant="primary" loading={revisaMassa.isPending} disabled={!notaMassa.trim()} onClick={() => revisaMassa.mutate({ status: 'justificado', nota: notaMassa.trim() })}>Justificar</Button></>}>
          <Field label="Justificativa" hint="Vale para todos os contratos selecionados e fica registrada com o seu nome."><Input value={notaMassa} onChange={(e) => setNotaMassa(e.target.value)} placeholder="ex.: faturamento só no dia 1" /></Field>
        </Modal>
      )}
      <Card className="overflow-hidden">
        {totais.isLoading ? <Spinner /> : !lista.length ? <Empty title="Nenhum contrato neste filtro">Importe o cadastro (BASE) e o consolidado do mês.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead><tr className="border-b border-ink-100 bg-brand-25">
                {podeEditar && <th className={cn(th, 'w-8')}><input type="checkbox" className="size-4 accent-brand-600" aria-label="Selecionar os contratos exibidos" checked={lista.slice(0, limite).length > 0 && lista.slice(0, limite).every(({ t }) => sel.has(t.contrato))} onChange={(e) => setSel((s) => { const n = new Set(s); for (const { t } of lista.slice(0, limite)) { if (e.target.checked) n.add(t.contrato); else n.delete(t.contrato) } return n })} /></th>}
                <th className={th} aria-label="Detalhe" /><Ordem c="cliente" rotulo="Cliente" atual={col} dir={dir} onOrdena={ordena} /><Ordem c="contrato" rotulo="Contrato" atual={col} dir={dir} onOrdena={ordena} /><Ordem c="etapa" rotulo="Etapa" atual={col} dir={dir} onOrdena={ordena} /><Ordem c="unidades" rotulo="Unidades" atual={col} dir={dir} onOrdena={ordena} direita /><Ordem c="placas" rotulo="Placas" atual={col} dir={dir} onOrdena={ordena} direita />
                <Ordem c="servicos" rotulo="Serviços" atual={col} dir={dir} onOrdena={ordena} direita /><Ordem c="valor" rotulo="Valor calculado" atual={col} dir={dir} onOrdena={ordena} direita /><th className={cn(th, 'text-right')}>Referência</th><Ordem c="diferenca" rotulo="Diferença" atual={col} dir={dir} onOrdena={ordena} direita /><th className={th}>O que mudou</th><th className={th}>Vínculos</th><Ordem c="checklist" rotulo="Resolvido" atual={col} dir={dir} onOrdena={ordena} />
              </tr></thead>
              <tbody>
                {lista.slice(0, limite).map(({ t, c, a }) => {
                  const exp = aberto === t.contrato
                  const verde = completo(a)
                  return (
                    <Fragment key={t.contrato}>
                      <tr id={`ct-${t.contrato}`} onClick={() => abre(t.contrato, exp)} className={cn('scroll-mt-3 cursor-pointer border-b', exp ? (verde ? 'border-b-0 bg-emerald-50' : 'border-b-0 bg-brand-50') : 'border-ink-200', !exp && (verde ? 'bg-emerald-50 hover:bg-emerald-100/70' : 'hover:bg-brand-25'))} data-completo={verde || undefined}>
                        {podeEditar && <td className={cn(td, 'w-8', exp && 'border-l-4 border-l-brand-600')} onClick={(e) => e.stopPropagation()}><input type="checkbox" className="size-4 accent-brand-600" checked={sel.has(t.contrato)} aria-label={`Selecionar ${nomeDe(t.contrato) || t.contrato}`} onChange={(e) => setSel((s) => { const n = new Set(s); if (e.target.checked) n.add(t.contrato); else n.delete(t.contrato); return n })} /></td>}
                        <td className={cn(td, 'w-8', exp && !podeEditar && 'border-l-4 border-l-brand-600')}>{exp ? <ChevronUp className="size-4" aria-hidden /> : <ChevronDown className="size-4" aria-hidden />}</td>
                        <td className={cn(td, 'font-medium')}>{nomeDe(t.contrato) || '—'}{etiquetaValidacao(t.contrato)}{faltaItens(t).length > 0 && <Badge tone="warn" className="ml-1.5" title={`Serviço(s) do contrato sem itens nas unidades: ${faltaItens(t).join(', ')}`}>serviço sem itens</Badge>}{movs?.has(t.contrato) && <Badge tone="warn" className="ml-1.5" title={movs.get(t.contrato)!.map((m) => m.detalhe).join(' · ')}>movimentação a revisar</Badge>}{t.itens_ativos + t.itens_suspensos === 0 && <Badge tone="neutral" className="ml-1.5">sem itens ativos</Badge>}{t.itens_suspensos > 0 && <Badge tone="warn" className="ml-1.5" title="Itens suspensos: aparecem aqui, mas não cobram">{t.itens_suspensos} suspenso(s)</Badge>}{porNunca.has(t.contrato) && (porNunca.get(t.contrato)?.implantacao == null ? <Badge tone="danger" className="ml-1.5" title="Nunca teve faturamento: confirme se o serviço faturado não é implantação">nunca faturou · consultar</Badge> : <Badge tone={porNunca.get(t.contrato)?.implantacao ? 'brand' : 'neutral'} className="ml-1.5">{porNunca.get(t.contrato)?.implantacao ? 'implantação' : 'nunca faturou · não é implantação'}</Badge>)}{c?.anual && <Badge tone="brand" className="ml-1.5" title={c.anual_fatura_no_mes ? 'Contrato anual que fatura neste mês' : 'Contrato anual: não fatura neste mês'}>{c.anual_fatura_no_mes ? 'Anual · fatura agora' : 'Anual · fora do mês'}</Badge>}{c?.situacao_omie && c.situacao_omie !== 'Ativo' && <Badge tone="warn" className="ml-1.5">{c.situacao_omie} no Omie</Badge>}</td>
                        <td className={cn(td, 'tabular')}>{t.contrato}</td>
                        <td className={cn(td, 'text-[12px] text-ink-600')}>{c?.etapa ?? '—'}</td>
                        <td className={cn(td, 'tabular text-right')}>{int(t.unidades)}</td>
                        <td className={cn(td, 'tabular text-right font-medium')}>{int(t.placas)}</td>
                        <td className={cn(td, 'tabular text-right')}>{int(t.servicos)}</td>
                        <td className={cn(td, 'tabular text-right font-semibold')}>{c ? brl(c.valor_novo) : '—'}{implDe(t.contrato) > 0 && <span className="block text-[11px] font-normal text-cyan-800" title="Implantação a faturar neste mês por OS: não entra no valor mensal do contrato">+ implantação {brl(implDe(t.contrato))}</span>}{!!c?.pendentes_manuais && <span className="block text-[11px] font-normal text-orange-700">+ {c.pendentes_manuais} manual(is)</span>}</td>
                        <td className={cn(td, 'tabular text-right text-ink-600')} title={c?.fonte_referencia ?? 'sem referência'}>{c?.valor_referencia == null ? '—' : brl(c.valor_referencia)}</td>
                        <td className={cn(td, 'tabular text-right', c && c.diferenca_referencia > 0.5 ? 'text-cyan-800' : c && c.diferenca_referencia < -0.5 ? 'text-danger-700' : 'text-ink-400')}>{!c || Math.abs(c.diferenca_referencia) < 0.5 ? '—' : dif(c.diferenca_referencia)}</td>
                        <td className={td}>
                          <div className="flex flex-wrap gap-1">
                            {!!c?.qtd_faixa && <Badge tone="warn">{c.qtd_faixa} faixa</Badge>}{!!c?.qtd_valor && <Badge tone="brand">{c.qtd_valor} valor</Badge>}
                            {!!c?.qtd_novos && <Badge tone="ok">{c.qtd_novos} novo(s)</Badge>}{!!c?.qtd_removidos && <Badge tone="danger">{c.qtd_removidos} saiu</Badge>}
                            {c && c.qtd_alteradas === 0 && Math.abs(c.diferenca_referencia) > 0.5 && <Badge tone="neutral">preço/contrato</Badge>}
                          </div>
                        </td>
                        <td className={td}><BadgesVinculo v={porVinc.get(t.contrato)} /></td>
                        <td className={td}>{verde ? <span className="inline-flex items-center gap-1 text-[12px] text-emerald-700" title={a?.conferido_por ? `${a.conferido_por}${a.conferido_em ? ` · ${new Date(a.conferido_em).toLocaleDateString('pt-BR')}` : ''}` : undefined}><Check className="size-4" aria-hidden />resolvido</span> : <span className="text-[12px] text-ink-400">pendente</span>}
                        </td>
                      </tr>
                      {exp && <tr className="border-b-4 border-ink-200 bg-brand-50">{podeEditar && <td className="border-l-4 border-l-brand-600" />}<td className={cn(!podeEditar && 'border-l-4 border-l-brand-600')} /><td colSpan={12} className="px-3 pb-4 pt-1"><ServicosDoContrato competencia={competencia} contrato={t.contrato} situacao={situacaoDe.get(t.contrato) ?? null} validacao={validacaoDe.get(t.contrato)} cliente={nomeDe(t.contrato) || null} total={t} resumo={c} podeEditar={podeEditar} itemPorId={itemPorId} onEditar={onEditar} consulta={porNunca.get(t.contrato)} vinculo={porVinc.get(t.contrato)} anual={!!c?.anual} /></td></tr>}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
            {lista.length > limite && <div className="p-3 text-center"><Button size="sm" onClick={() => setLimite((l) => l + 200)}>Mostrar mais ({int(lista.length - limite)} restantes)</Button></div>}
          </div>
        )}
      </Card>
    </div>
  )
}

function ServicosDoContrato({ competencia, contrato, situacao, validacao, cliente, total, resumo, podeEditar, itemPorId, onEditar, consulta, vinculo, anual }: { competencia: string; contrato: string; situacao: string | null; validacao?: ValidacaoContrato; cliente: string | null; total: FatContratoTotal; resumo?: FatContrato; podeEditar: boolean; itemPorId: Map<number, FatItem>; onEditar: (i: FatItem) => void; consulta?: FatContratoNuncaFaturou; vinculo?: FatVinculo; anual: boolean }) {
  const qc = useQueryClient()
  const toast = useToast()
  const s = useFatContratoServicos(competencia, contrato)
  const andamentoDoMes = useFatAndamento(competencia)
  const linhasDoContrato = useFatLinhas(competencia, contrato)
  const calculaAgora = useMutation({
    mutationFn: () => calcularFaturamento(competencia),
    onSuccess: async () => { await invalidarFaturamento(qc); toast('Faturamento recalculado') },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível calcular', 'error'),
  })
  // serviço com R$ 0,00: mostra o porquê (a memória da linha que tem o preço, ou da primeira que não cobra)
  const motivoZero = (codigo: string | null) => {
    const ls = (linhasDoContrato.data ?? []).filter((l) => l.codigo_produto === codigo)
    const l = ls.find((x) => !x.cobra) ?? ls.find((x) => x.cobra && Number(x.valor_final ?? 0) === 0 && x.faixa) ?? ls.find((x) => x.cobra && Number(x.valor_final ?? 0) === 0)
    const m = l?.memoria?.trim()
    return m ? (m.length > 150 ? m.slice(0, 147) + '…' : m) : null
  }
  const checklistMarcado = !!(andamentoDoMes.data ?? []).find((a) => a.contrato === contrato && (a.conferido || a.faturado))
  const unidades = useFatContratoUnidades(competencia, contrato)
  const [editando, setEditando] = useState<FatContratoServico | null>(null)
  const [unidadesDe, setUnidadesDe] = useState<FatContratoServico | null>(null)
  const [adicionando, setAdicionando] = useState(false)
  const [kitsDe, setKitsDe] = useState<{ codigo: string | null; produto: string | null } | null>(null)
  const [aba, setAba] = useState<'servicos' | 'unidades' | 'linhas' | 'ligacoes'>('servicos')
  const [menuAdd, setMenuAdd] = useState(false)
  const itensDoContrato = [...itemPorId.values()].filter((i) => i.contrato === contrato)
  const projetos = useFatContratoProjeto().data
  const projetoAtual = (projetos ?? []).find((p) => p.contrato === contrato)?.projeto_omie ?? itensDoContrato.find((i) => i.projeto_omie)?.projeto_omie ?? ''
  const muda = useMutation({
    mutationFn: async (v: { tipo: 'projeto'; valor: string } | { tipo: 'excluir'; servico: FatContratoServico }) => {
      if (v.tipo === 'projeto') { const n = await definirProjetoContrato(contrato, v.valor); await recalcular(competencia); return `Tipo do contrato alterado para ${v.valor} em ${n} item(ns) e faturamento recalculado` }
      const ids = itensDoContrato.filter((i) => i.codigo_produto === v.servico.codigo_produto).map((i) => i.id)
      const r = await excluirItens(ids); await recalcular(competencia)
      return `Serviço ${v.servico.codigo_produto ?? ''} excluído do contrato: ${r.excluidos} item(ns) removido(s)${r.inativados ? ` e ${r.inativados} ficou(aram) INATIVO(s) por ter(em) cobrado no mês anterior` : ''}`
    },
    onSuccess: async (msg) => { await invalidarFaturamento(qc); toast(msg) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  // serviço POR KIT: os kits são do contrato (linhas de kit); cobra pela quantidade de kits e pelo valor de cada linha, sem depender das unidades
  const resumoDeKits = (codigo: string | null) => resumoKits(itensDoContrato, contrato, codigo)
  const kitsAntigos = kitsPorUnidade(itensDoContrato, contrato)
  const [comoOmie, setComoOmie] = useState(false)
  const [implantando, setImplantando] = useState(false)
  const aplicaTodos = useMutation({
    mutationFn: async () => { const r = await aplicarTodosServicos(contrato); await calcularFaturamento(competencia); return r },
    onSuccess: async (r) => { await invalidarFaturamento(qc); toast(r.itens_criados ? `${int(r.itens_criados)} item(ns) criado(s) nas unidades vinculadas. Faturamento recalculado.` : 'Nada a aplicar: as unidades vinculadas já têm os itens.') },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível aplicar os serviços', 'error'),
  })
  const aplicaUm = useMutation({
    mutationFn: async (codigo: string) => { const r = await aplicarServicosContrato(contrato, U.filter((u) => u.conta !== false).map((u) => ({ cod_empresa: u.cod_empresa, cod_unidade: u.cod_unidade })), [codigo]); await calcularFaturamento(competencia); return r },
    onSuccess: async (r) => { await invalidarFaturamento(qc); toast(`Serviço aplicado: ${int(r.criados)} item(ns) criado(s) nas unidades. Faturamento recalculado.`) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível aplicar o serviço', 'error'),
  })
  const implMesContrato = useImplantacoesMes(competencia).data?.get(contrato) ?? 0
  const movsContrato = useMovimentacoesPendentes().data?.get(contrato) ?? []
  const revisaMov = useMutation({
    mutationFn: () => revisarMovimentacoes(contrato),
    onSuccess: async () => { await invalidarFaturamento(qc); toast('Movimentações dadas como revisadas') },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível registrar', 'error'),
  })
  const pergunta = usePerguntaImplantacao(contrato, competencia)
  const semImplantacao = useMutation({
    mutationFn: () => registrarImplantacaoDoMes({ contrato, competencia, tem: false }),
    onSuccess: async () => { await invalidarFaturamento(qc); toast('Resposta registrada: sem implantação neste mês') },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível registrar', 'error'),
  })
  const [unidadeDesv, setUnidadeDesv] = useState<{ cod_empresa: number; cod_unidade: number; nome: string } | null>(null)
  const [unidadeServ, setUnidadeServ] = useState<{ cod_empresa: number; cod_unidade: number; nome: string } | null>(null)
  const desvincula = useMutation({
    mutationFn: async (v: { cod: number }) => { const r = await desvincularEmpresaDoContrato(v.cod, contrato); await calcularFaturamento(competencia); return r },
    onSuccess: async (r) => { await invalidarFaturamento(qc); toast(`Empresa desvinculada do contrato ${contrato}: ${r.unidades} unidade(s) soltas, ${r.itens} item(ns) sem contrato. Faturamento recalculado.`) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível desvincular', 'error'),
  })
  const [cancelando, setCancelando] = useState<AlvoCancelamento | null>(null)
  const resolver = useMutation({
    mutationFn: async () => {
      try { await resolverContrato(competencia, contrato, false, null) }
      catch (e) {
        // contrato com desconto em vigor: pede a confirmação de que o desconto foi revisado
        if (e instanceof Error && /desconto em vigor/i.test(e.message) && await confirmar(`O contrato ${contrato} tem desconto em vigor. Confirma que o desconto foi revisado?`)) await resolverContrato(competencia, contrato, true, null)
        else throw e
      }
    },
    onSuccess: async () => { await invalidarFaturamento(qc); toast(`Contrato ${contrato} marcado como revisado`) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível marcar como revisado', 'error'),
  })
  const destravar = useMutation({
    mutationFn: async () => { await definirAndamento(competencia, contrato, 'conferido', false); await definirAndamento(competencia, contrato, 'faturado', false); await calcularFaturamento(competencia) },
    onSuccess: async () => { await invalidarFaturamento(qc); toast('Contrato reaberto e recalculado: confira de novo e resolva o contrato.') },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível recalcular', 'error'),
  })
  const converter = useMutation({
    mutationFn: () => converterKits(contrato),
    onSuccess: async (r) => { await invalidarFaturamento(qc); toast(r.travados.length ? 'Contrato já resolvido: destrave o contrato para converter os kits.' : r.sem_preco_ou_quantidade > 0 && !r.convertidos ? 'Não converteu: o kit por unidade está sem valor ou sem quantidade. Edite o kit (valor e quantidade maiores que zero) e converta de novo.' : `Kits convertidos para o contrato (${int(r.itens_por_unidade)} item(ns) por unidade agrupado(s)). Calcule o faturamento para atualizar os valores.`) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível converter', 'error'),
  })
  const porUnidade = (codigo: string | null) => [...itemPorId.values()].some((i) => i.contrato === contrato && i.codigo_produto === codigo && i.status !== 'INATIVO' && !!i.faixa_por_unidade)
  const mudaFaixa = useMutation({
    mutationFn: async (v: { codigo: string | null; modo: FaixaModo }) => { await atualizarServicoContrato(contrato, v.codigo, { faixa_modo: v.modo }, null, ['ATIVO', 'SUSPENSO']); await recalcular(competencia) },
    onSuccess: async () => { await invalidarFaturamento(qc); toast('Modelo da faixa alterado e faturamento recalculado') },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  // valor fixo: uma vez para o contrato (constante) ou em cada unidade (cada item cobra o valor)
  const mudaFixo = useMutation({
    mutationFn: async (v: { codigo: string | null; valor: number; umaVez: boolean }) => { await atualizarServicoContrato(contrato, v.codigo, { valor_fixo: v.valor }, v.umaVez, ['ATIVO', 'SUSPENSO']); await recalcular(competencia) },
    onSuccess: async (_r, v) => { await invalidarFaturamento(qc); toast(v.umaVez ? 'Valor fixo cobrado uma vez no contrato e faturamento recalculado' : 'Valor fixo cobrado em cada unidade e faturamento recalculado') },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  if (s.isLoading) return <Spinner />
  const L = s.data ?? []
  const U = unidades.data ?? []
  const nAlertas = vinculo?.alertas.length ?? 0
  const nLigacoes = ligacoesRelevantes(vinculo)
  const abas: Array<[typeof aba, string, React.ReactNode]> = [
    ['servicos', 'Serviços', <span key="n" className="ml-1 text-ink-400">{L.length}</span>],
    ['unidades', 'Unidades', <span key="n" className="ml-1 text-ink-400">{U.length}{U.some((u) => u.nova) ? ' · há sem serviço' : ''}</span>],
    ['linhas', 'Linhas e valores manuais', resumo?.pendentes_manuais ? <Badge key="n" tone="warn" className="ml-1.5">{resumo.pendentes_manuais}</Badge> : null],
    ['ligacoes', 'Ligações', nAlertas ? <Badge key="n" tone="warn" className="ml-1.5" title="Alertas de vínculo pendentes">{nAlertas}</Badge> : <span key="n" className="ml-1 text-ink-400">{nLigacoes}</span>],
  ]
  return (
    <div className="space-y-3 rounded-xl border border-l-4 border-ink-100 border-l-brand-600 bg-white p-4 shadow-sm">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[12.5px] text-ink-600">
        <label className="flex items-center gap-2"><span className="font-medium">Tipo no Omie</span>
          <Select value={projetoAtual} disabled={!podeEditar || muda.isPending} aria-label="Tipo no Omie do contrato" className="w-40" title="Constante, Variavel, Pre Nota, Validação, Projeto 30- e Cartão de Crédito valem para o contrato inteiro, não para a unidade" onChange={(e) => { const novo = e.target.value; if (novo && novo !== projetoAtual) void confirmar(`Trocar o tipo do contrato ${contrato} para ${novo}? Vale para todas as unidades e serviços dele.`).then((ok) => { if (ok) muda.mutate({ tipo: 'projeto', valor: novo }) }) }}>
            {!projetoAtual && <option value="">—</option>}{!(TIPOS_PROJETO as readonly string[]).includes(projetoAtual) && projetoAtual && <option>{projetoAtual}</option>}{TIPOS_PROJETO.map((t) => <option key={t}>{t}</option>)}
          </Select>
        </label>
        <span><b>{int(total.unidades)}</b> unidade(s) · <b>{int(total.placas)}</b> placas{total.multas_placas != null && <> · <b>{int(total.multas_placas)}</b> placas monitoradas (multas)</>}{total.multas_indicacoes != null && <> · <b>{int(total.multas_indicacoes)}</b> indicações de condutor</>} · {int(total.servicos)} serviço(s) · calculado <b>{resumo ? brl(resumo.valor_novo) : '—'}</b>{implMesContrato > 0 && <> · implantação <b>{brl(implMesContrato)}</b> (OS) · total do mês <b>{brl((resumo?.valor_novo ?? 0) + implMesContrato)}</b></>}</span>
        <span title="Nos serviços por faixa a regra é somar as placas de todas as unidades do contrato: a faixa é aplicada ao total e cobra uma vez (cada unidade pela própria faixa é a exceção)." className="inline-flex cursor-help"><Info className="size-4 text-ink-400" aria-label="Como as placas são cobradas" /></span>
        <Button size="sm" title="Mostra este contrato do jeito que o Omie lança: serviços com descrição, quantidade, valor unitário, desconto e total" onClick={() => setComoOmie(true)}>Ver como no Omie</Button>
        {comoOmie && <ComoNoOmie contrato={contrato} competencia={competencia} onClose={() => setComoOmie(false)} />}
        {cancelando && <CancelarServicoModal contrato={contrato} alvo={cancelando} onClose={() => setCancelando(null)} aposCancelar={async () => { await recalcular(competencia); await invalidarFaturamento(qc) }} />}
        {!checklistMarcado && podeEditar && (
          <Button size="sm" variant="primary" loading={resolver.isPending} title="Marca este contrato como revisado (conferido) neste mês, igual ao cartão do Resolver o mês. O valor calculado fica travado até destravar." onClick={() => resolver.mutate()}>Marcar como revisado</Button>
        )}
        {checklistMarcado && podeEditar && (
          <span className="inline-flex items-center gap-1">
            <Badge tone="warn" title="O que você alterar no cadastro grava, mas o valor calculado só muda depois de destravar o contrato e recalcular."><Lock className="mr-1 size-3" aria-hidden />Resolvido · cálculo travado</Badge>
            <Button size="sm" variant="ghost" loading={destravar.isPending} onClick={() => { void confirmar(`Reabrir o contrato ${contrato} (desfaz o resolvido) e recalcular? Depois é preciso resolver de novo.`).then((ok) => { if (ok) { destravar.mutate(); } })}}>Destravar e recalcular</Button>
          </span>
        )}
        {podeEditar && (
          <div className="relative ml-auto">
            <Button size="sm" onClick={() => setMenuAdd((m) => !m)} aria-haspopup="menu" aria-expanded={menuAdd}><Plus className="size-3.5" aria-hidden />Adicionar</Button>
            {menuAdd && <>
              <div className="fixed inset-0 z-10" onClick={() => setMenuAdd(false)} aria-hidden />
              <div role="menu" className="absolute right-0 z-20 mt-1 w-56 rounded-lg border border-ink-100 bg-white p-1 text-[13px] shadow-lg">
                <button role="menuitem" className="block w-full rounded px-3 py-1.5 text-left hover:bg-brand-25" onClick={() => { setMenuAdd(false); setAdicionando(true) }}>Serviço ao contrato…</button>
                <button role="menuitem" className="block w-full rounded px-3 py-1.5 text-left hover:bg-brand-25" onClick={() => { setMenuAdd(false); setKitsDe({ codigo: null, produto: null }) }}>Kits ao contrato…</button>
                <button role="menuitem" className="block w-full rounded px-3 py-1.5 text-left hover:bg-brand-25" onClick={() => { setMenuAdd(false); setImplantando(true) }}>Implantação do mês…</button>
              </div>
            </>}
          </div>
        )}
      </div>
      {U.length > 0 && L.some((x) => x.origem !== 'modelo' && x.codigo_produto && x.codigo_produto !== 'IMPLANTACAO' && x.modo !== 'POR KIT' && x.itens_total > 0 && x.itens_ativos + x.itens_suspensos === 0) && (
        <p className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-[12.5px] text-amber-900">
          <span><b>Serviço inativo em todas as unidades:</b> {L.filter((x) => x.origem !== 'modelo' && x.codigo_produto && x.codigo_produto !== 'IMPLANTACAO' && x.modo !== 'POR KIT' && x.itens_total > 0 && x.itens_ativos + x.itens_suspensos === 0).map((x) => x.codigo_produto).join(', ')}. Use “Ativar nas unidades” na linha do serviço para ligá-lo de volta nas unidades vinculadas, com o mesmo preço.</span>
        </p>
      )}
      {U.length > 0 && L.some((x) => x.origem === 'modelo' && x.codigo_produto !== 'IMPLANTACAO') && (
        <p className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-[12.5px] text-amber-900">
          <span><b>Serviço do contrato ainda sem itens nas unidades:</b> {L.filter((x) => x.origem === 'modelo' && x.codigo_produto !== 'IMPLANTACAO').map((x) => x.codigo_produto).join(', ')}. Sem os itens, eles valem só pelo cadastro e não cobram por placa.</span>
          {podeEditar && <Button size="sm" variant="primary" loading={aplicaTodos.isPending} onClick={() => aplicaTodos.mutate()}>Aplicar às unidades e recalcular</Button>}
        </p>
      )}
      {movsContrato.length > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-[12.5px] text-amber-900">
          <div className="flex flex-wrap items-center gap-2">
            <b>Movimentação a revisar ({movsContrato.length}).</b>
            <span>O contrato mudou por movimentação; confira se o valor e os serviços continuam certos. Conferir o contrato de novo, ou o botão ao lado, dá o aviso como revisado.</span>
            {podeEditar && <Button size="sm" className="ml-auto" loading={revisaMov.isPending} onClick={() => revisaMov.mutate()}>Marcar como revisada</Button>}
          </div>
          <ul className="mt-1.5 list-disc space-y-0.5 pl-5">
            {movsContrato.map((m) => <li key={m.id}><b>{ROTULO_MOVIMENTACAO[m.tipo] ?? m.tipo}</b> · {m.detalhe} <span className="text-amber-700">({new Date(m.em).toLocaleDateString('pt-BR')}{m.por_nome ? ` · ${m.por_nome}` : ''})</span></li>)}
          </ul>
        </div>
      )}
      {implMesContrato > 0 && (
        <p className="rounded-lg border border-cyan-300 bg-cyan-50 p-2.5 text-[12.5px] text-cyan-900">
          <b>Será faturada implantação neste mês: {brl(implMesContrato)}</b>, por OS (aba Implantações (OS)). O valor mensal do contrato ({resumo ? brl(resumo.valor_novo) : '—'}) <b>não inclui</b> a implantação; o <b>total do mês</b> é {brl((resumo?.valor_novo ?? 0) + implMesContrato)}.
          {pergunta.data?.modo === 'so_implantacao' && ' Neste mês só a implantação é faturada: a mensalidade começa no mês seguinte.'}
        </p>
      )}
      {podeEditar && situacao === 'Ativo' && total.unidades === 0 && !pergunta.isLoading && pergunta.data === null && (
        <p className="flex flex-wrap items-center gap-2 rounded-lg border border-cyan-300 bg-cyan-50 p-2.5 text-[12.5px] text-cyan-900">
          <span><b>Contrato novo (ainda sem unidades).</b> Tem implantação a faturar neste mês? Se tiver, diga se será faturada só a implantação ou também os serviços, para o valor do mês sair certo.</span>
          <Button size="sm" variant="primary" onClick={() => setImplantando(true)}>Responder</Button>
          <Button size="sm" loading={semImplantacao.isPending} onClick={() => semImplantacao.mutate()}>Não tem implantação</Button>
        </p>
      )}
      {unidadeServ && <ServicosDaUnidade contrato={contrato} competencia={competencia} unidade={unidadeServ} servicos={L} itens={itensDoContrato} onClose={() => setUnidadeServ(null)} />}
      {unidadeDesv && <DesvincularUnidade contrato={contrato} unidade={unidadeDesv} competencia={competencia} onClose={() => setUnidadeDesv(null)} />}
      {implantando && <ImplantacaoDoMes contrato={contrato} competencia={competencia} servicos={[...new Map(L.filter((x) => x.codigo_produto && x.codigo_produto !== 'IMPLANTACAO').map((x) => [x.codigo_produto as string, x.produto ?? ''] as const)).entries()].map(([codigo, nome]) => ({ codigo, nome }))} onClose={() => setImplantando(false)} />}
      {kitsAntigos.length > 0 && podeEditar && <p className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-[12.5px] text-amber-900"><span><b>{kitsAntigos.length}</b> kit(s) deste contrato estão cadastrados por unidade. Os kits são do contrato: converta para somar a quantidade e o valor sem depender das unidades.{kitsAntigos.some((k) => !((k.kit_valor ?? 0) > 0 && (k.kit_qtd ?? 0) > 0)) && <b className="text-rose-700"> Atenção: há kit sem valor ou sem quantidade ({kitsAntigos.filter((k) => !((k.kit_valor ?? 0) > 0 && (k.kit_qtd ?? 0) > 0)).map((k) => `${k.unidade ?? 'unidade'}: valor ${k.kit_valor ?? '—'}, qtd ${k.kit_qtd ?? '—'}`).join('; ')}). Preencha o valor e a quantidade antes de converter.</b>}</span><Button size="sm" loading={converter.isPending} onClick={() => { void confirmar(`Converter os kits por unidade do contrato ${contrato} em kits do contrato? Os itens por unidade ficam inativos.`).then((ok) => { if (ok) { converter.mutate(); } })}}>Converter para kits do contrato</Button></p>}
      <CardValidacaoContrato competencia={competencia} contrato={contrato} cliente={cliente} situacao={situacao} validacao={validacao} podeEditar={podeEditar} />
      {/valida/i.test(projetoAtual) && <CardConferenciaValidacao competencia={competencia} contrato={contrato} valorTotal={resumo?.valor_novo ?? null} valorGeral={resumo?.ajuste_geral ?? null} motivoGeral={resumo?.ajuste_geral_motivo ?? null} pendentes={resumo?.pendentes_manuais ?? 0} podeEditar={podeEditar} />}
      {consulta && <ConsultaImplantacao competencia={competencia} contrato={contrato} consulta={consulta} podeEditar={podeEditar} />}
      <div role="tablist" className="flex flex-wrap gap-1 border-b border-ink-100">
        {abas.map(([k, rot, extra]) => (
          <button key={k} role="tab" aria-selected={aba === k} onClick={() => setAba(k)} className={cn('-mb-px border-b-2 px-3 py-1.5 text-[12.5px] font-medium', aba === k ? 'border-brand-600 text-brand-700' : 'border-transparent text-ink-500 hover:text-ink-800')}>{rot}{extra}</button>
        ))}
      </div>
      {aba === 'servicos' && (
        <div className="overflow-x-auto">
      <table className="w-full text-[12.5px]">
        <thead><tr className="text-left text-[11px] uppercase tracking-wide text-ink-500">
          <th className="py-1 pr-2">Serviço</th><th className="pr-2">Modo</th><th className="pr-2">Preço</th><th className="pr-2 text-right">Unidades</th><th className="pr-2 text-right">Placas</th><th className="pr-2 text-right" title="Placas que passam do limite da primeira faixa (FX1)">Adicionais</th><th className="pr-2">Faixa</th><th className="pr-2 text-right">Valor</th><th className="pr-2">Cobrança</th><th />
        </tr></thead>
        <tbody>
          {L.map((x) => (
            <tr key={x.codigo_produto ?? 'sem'} className={cn('border-t border-ink-100 align-top', x.itens_ativos + x.itens_suspensos === 0 && 'text-ink-400')}>
              <td className="py-1.5 pr-2">{x.codigo_produto ?? '—'}{x.origem === 'modelo' && <Badge tone="neutral" className="ml-1.5" title="Serviço cadastrado no contrato, ainda sem unidades: não entra no valor calculado até haver unidades">só no contrato</Badge>}{x.itens_suspensos > 0 && <Badge tone="warn" className="ml-1.5">{x.itens_ativos === 0 ? 'suspenso' : `${x.itens_suspensos} suspenso(s)`}</Badge>}<span className="block text-[11px] text-ink-500">{x.produto}</span></td>
              <td className="pr-2">{x.modo ?? '—'}</td>
              <td className="tabular pr-2 text-[12px]">{x.origem === 'modelo' ? resumoPreco(x.modo, x.preco ?? {}) : x.itens_ativos + x.itens_suspensos > 0 ? (x.modo === 'POR KIT' ? (resumoDeKits(x.codigo_produto).texto || resumoPreco(x.modo, x.preco ?? {})) : resumoPreco(x.modo, x.preco ?? {}).replace(/ · adicional$/, '')) : '—'}
                {x.modo === 'PLACA-FAIXA' && x.itens_ativos + x.itens_suspensos > 0 && podeEditar && (
                  <Select value={x.preco?.faixa_modo === 'ADICIONAL' ? 'ADICIONAL' : 'SUBSTITUI'} onChange={(e) => mudaFaixa.mutate({ codigo: x.codigo_produto, modo: e.target.value as FaixaModo })} aria-label={`Modelo da faixa do serviço ${x.codigo_produto ?? ''}`} className="mt-1 h-7 w-44 text-[12px]">
                    <option value="SUBSTITUI">Substitui a faixa</option><option value="ADICIONAL">Placa adicional</option>
                  </Select>)}
                {x.modo === 'VALOR FIXO' && x.itens_ativos + x.itens_suspensos > 0 && podeEditar && typeof x.preco?.valor_fixo === 'number' && (
                  <Select value={x.soma_grupo ? 'UMA_VEZ' : 'UNIDADE'} disabled={mudaFixo.isPending} onChange={(e) => mudaFixo.mutate({ codigo: x.codigo_produto, valor: x.preco?.valor_fixo as number, umaVez: e.target.value === 'UMA_VEZ' })} aria-label={`Como o valor fixo do serviço ${x.codigo_produto ?? ''} é cobrado`} className="mt-1 h-7 w-56 text-[12px]">
                    <option value="UMA_VEZ">Valor fixo: uma vez no contrato</option><option value="UNIDADE">Valor fixo: em cada unidade</option>
                  </Select>)}</td>
              <td className="tabular pr-2 text-right">{x.unidades}</td>
              <td className="tabular pr-2 text-right font-medium">{x.placas}</td>
              <td className="tabular pr-2 text-right" title={placasAdicionais(x) == null ? undefined : `${int(x.placas - (placasAdicionais(x) ?? 0))} dentro da primeira faixa + ${int(placasAdicionais(x) ?? 0)} adicionais`}>{placasAdicionais(x) == null ? <span className="text-ink-300">—</span> : <span className={placasAdicionais(x) ? 'font-medium text-brand-700' : 'text-ink-400'}>{int(placasAdicionais(x) ?? 0)}</span>}</td>
              <td className="pr-2">{x.faixa ?? '—'}</td>
              <td className="tabular pr-2 text-right font-semibold">{x.valor == null ? '—' : brl(x.valor)}{x.origem === 'modelo' && <span className="block text-[11px] font-normal text-ink-500" title="Sem unidades não há placas: vale o valor do cadastro do contrato (primeira faixa, valor fixo). Serviço por placa só passa a valer com as unidades.">{x.modo === 'PLACA-FIXO' || x.modo === 'COLABORADOR' || String(x.preco?.faixa1_por_placa) === 'true' ? 'por placa: só com unidades' : 'valor do cadastro'}</span>}{(x.valor == null || x.valor === 0) && x.itens_ativos > 0 && motivoZero(x.codigo_produto) && <span className="block max-w-[16rem] text-[11px] font-normal text-orange-700">{motivoZero(x.codigo_produto)}</span>}{x.valor == null && x.itens_ativos > 0 && !motivoZero(x.codigo_produto) && x.modo !== 'POR KIT' && <span className="block max-w-[16rem] text-[11px] font-normal text-orange-700">Sem cálculo deste serviço neste mês: o item foi criado depois do último cálculo. {podeEditar && <button type="button" className="font-medium underline" disabled={calculaAgora.isPending} onClick={() => calculaAgora.mutate()}>{calculaAgora.isPending ? 'Calculando…' : 'Calcular agora'}</button>} (se o contrato está resolvido, destrave e recalcule).</span>}</td>
              <td className="pr-2">{x.modo === 'VALOR FIXO' && x.soma_grupo ? <Badge tone="brand" title="O valor fixo vale uma vez para o contrato neste serviço, não por unidade">uma vez no contrato</Badge> : x.modo === 'PLACA-FAIXA' || x.soma_grupo ? (porUnidade(x.codigo_produto) ? <Badge tone="warn" title="Exceção: cada unidade paga a sua própria faixa">por unidade (exceção)</Badge> : <Badge tone="brand" title="A faixa vale para a soma das placas de todas as unidades do contrato neste serviço">soma das placas</Badge>) : x.modo === 'POR KIT' ? <Badge tone="brand" title="Cobra pela quantidade de kits (somada das unidades), não por unidade">por kit</Badge> : x.itens_ativos > 1 ? <span className="text-ink-500">por item</span> : ''}</td>
              <td className="text-right">{x.origem === 'modelo' ? <>{podeEditar && U.length > 0 && x.codigo_produto && x.codigo_produto !== 'IMPLANTACAO' && <Button size="sm" variant="primary" className="mr-1.5" loading={aplicaUm.isPending && aplicaUm.variables === x.codigo_produto} onClick={() => aplicaUm.mutate(x.codigo_produto as string)} title="Cria este serviço nas unidades vinculadas e recalcula">Aplicar às unidades</Button>}<Link to={rotaContrato(contrato)} className="inline-flex items-center gap-1 text-[12px] font-medium text-brand-700 hover:underline"><Pencil className="size-3.5" aria-hidden />Editar no contrato</Link></> : <>{podeEditar && U.length > 0 && x.codigo_produto && x.codigo_produto !== 'IMPLANTACAO' && x.itens_ativos + x.itens_suspensos === 0 && <Button size="sm" variant="primary" className="mr-1.5" loading={aplicaUm.isPending && aplicaUm.variables === x.codigo_produto} onClick={() => aplicaUm.mutate(x.codigo_produto as string)} title="Este serviço está inativo em todas as unidades: ativa nas unidades vinculadas, com o mesmo preço, e recalcula">Ativar nas unidades</Button>}{podeEditar && x.modo === 'POR KIT' && <Button size="sm" variant="ghost" onClick={() => setKitsDe({ codigo: x.codigo_produto, produto: x.produto })} title="Valor, quantidade e kits isentos do contrato"><Pencil className="size-3.5" aria-hidden />Kits</Button>}{podeEditar && x.modo !== 'POR KIT' && x.codigo_produto !== 'IMPLANTACAO' && <Button size="sm" variant="ghost" onClick={() => setUnidadesDe(x)} title="Escolher em quais unidades do contrato este serviço existe"><Users className="size-3.5" aria-hidden />Unidades</Button>}{podeEditar && <Button size="sm" variant="ghost" loading={muda.isPending} onClick={() => setCancelando({ codigo: x.codigo_produto ?? '', produto: x.produto, origem: 'cadastro', unidades: x.unidades, itens: x.itens_total })} title="Cancelar este serviço no contrato: vale a partir do próximo cálculo, com data e motivo, e fica no histórico do contrato (dá para reativar)" aria-label={`Excluir o serviço ${x.codigo_produto ?? ''}`}><Trash2 className="size-3.5" aria-hidden />Excluir</Button>}{podeEditar && x.codigo_produto !== 'IMPLANTACAO' && x.itens_ativos + x.itens_suspensos > 0 && <Button size="sm" variant="ghost" onClick={() => setEditando(x)}><Pencil className="size-3.5" aria-hidden />Editar serviço</Button>}</>}</td>
            </tr>
          ))}
          {L.some((x) => x.origem === 'modelo') && <tr><td colSpan={10} className="pt-1.5 text-[12px] text-ink-500">“Só no contrato”: serviços cadastrados no contrato que ainda não têm unidades. Sem placas, valem pelo cadastro: a primeira faixa nos serviços por faixa e o valor fixo; serviço cobrado por placa só passa a valer quando as unidades forem vinculadas.</td></tr>}
          <tr className="border-t-2 border-ink-200 font-semibold"><td className="py-1.5 pr-2" colSpan={4}>Total do contrato</td><td className="tabular pr-2 text-right">{int(total.placas)}</td><td /><td /><td className="tabular pr-2 text-right">{resumo ? brl(resumo.valor_novo) : '—'}</td><td colSpan={2} /></tr>
        </tbody>
      </table>
        </div>
      )}
      {aba === 'unidades' && (
        <div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {podeEditar && <SelecionarUnidadesDoContrato competencia={competencia} contrato={contrato} />}
          <span className="text-[12px] text-ink-500">Escolha unidades para vincular a este contrato, inclusive as novas do consolidado que ainda não têm serviço cadastrado.</span>
        </div>
        {podeEditar && [...new Map(U.filter((u) => u.cod_empresa != null).map((u) => [u.cod_empresa, u.empresa])).entries()].length > 0 && (
          <div className="mt-2 flex flex-wrap items-center gap-2 text-[12.5px]">
            <span className="text-ink-500">Empresas do Opslog neste contrato:</span>
            {[...new Map(U.filter((u) => u.cod_empresa != null).map((u) => [u.cod_empresa, u.empresa])).entries()].map(([cod, nome]) => (
              <span key={cod} className="inline-flex items-center gap-1 rounded-full border border-ink-200 bg-white py-0.5 pl-2.5 pr-1">{nome ?? 'Empresa'} <span className="text-ink-400">#{cod}</span>
                <Button size="sm" variant="ghost" loading={desvincula.isPending && desvincula.variables?.cod === cod} onClick={() => { void confirmar(`Desvincular a empresa ${nome ?? ''} (#${cod}) do contrato ${contrato}? Remove o código do Omie, solta as unidades do contrato e tira o contrato dos itens da empresa (nada é apagado; as unidades ficam sem contrato até serem vinculadas a outro).`).then((ok) => { if (ok) { desvincula.mutate({ cod }); } })}} aria-label={`Desvincular a empresa ${cod} do contrato`}>Desvincular</Button>
              </span>
            ))}
          </div>
        )}
        <table className="mt-2 w-full max-w-3xl text-[12.5px]">
          <thead><tr className="text-left text-[11px] uppercase tracking-wide text-ink-500"><th className="py-1 pr-2">Unidade</th><th className="pr-2 text-right">Placas</th><th className="pr-2 text-right">Itens ativos</th><th className="pr-2 text-right">Itens</th><th className="pr-2 text-right">Valor</th><th /></tr></thead>
          <tbody>{U.map((u) => <tr key={`${u.cod_empresa}|${u.cod_unidade}`} className={cn('border-t border-ink-100', u.itens_ativos === 0 && 'text-ink-400')}><td className="py-1 pr-2">{u.unidade ?? u.cod_unidade}{u.conta === false && <Badge tone="warn" className="ml-1.5" title="Unidade inativa no relatório de placas do Opslog (ou não operacional no consolidado): as placas dela não somam nem cobram">não conta</Badge>}{u.nova && <Badge tone="brand" className="ml-1.5" title="Vinculada pelo consolidado, ainda sem serviço cadastrado">sem serviço</Badge>}</td><td className="tabular pr-2 text-right">{u.placas}</td><td className="tabular pr-2 text-right">{u.itens_ativos}</td><td className="tabular pr-2 text-right">{u.itens}</td><td className="tabular pr-2 text-right">{brl(u.valor)}</td><td className="whitespace-nowrap text-right">{podeEditar && <Button size="sm" variant={u.itens_ativos === 0 ? 'primary' : 'secondary'} className="mr-1.5" onClick={() => setUnidadeServ({ cod_empresa: u.cod_empresa, cod_unidade: u.cod_unidade, nome: String(u.unidade ?? u.cod_unidade) })} title="Escolher quais serviços do contrato esta unidade tem" aria-label={`Serviços da unidade ${u.unidade ?? u.cod_unidade}`}>Serviços…</Button>}{podeEditar && <Button size="sm" onClick={() => setUnidadeDesv({ cod_empresa: u.cod_empresa, cod_unidade: u.cod_unidade, nome: String(u.unidade ?? u.cod_unidade) })} title="Tirar esta unidade do contrato, ou movê-la para outro" aria-label={`Desvincular a unidade ${u.unidade ?? u.cod_unidade}`}>Desvincular…</Button>}</td></tr>)}</tbody>
        </table>
        </div>
      )}
      {aba === 'linhas' && <div><LinhasContrato competencia={competencia} contrato={contrato} podeEditar={podeEditar} itemPorId={itemPorId} onEditar={onEditar} validacao={/valida/i.test(projetoAtual)} valorGeral={resumo?.ajuste_geral ?? null} /></div>}
      {aba === 'ligacoes' && <VinculosDoContrato competencia={competencia} contrato={contrato} valorCalculado={resumo?.valor_novo ?? null} vinculo={vinculo} anual={anual} podeEditar={podeEditar} />}
      {unidadesDe && <ServicoUnidades competencia={competencia} contrato={contrato} codigo={unidadesDe.codigo_produto} produto={unidadesDe.produto} itens={itensDoContrato.filter((i) => i.codigo_produto === unidadesDe.codigo_produto)} onClose={() => setUnidadesDe(null)} />}
      {kitsDe && <KitsContrato competencia={competencia} contrato={contrato} codigo={kitsDe.codigo} produto={kitsDe.produto} itensContrato={itensDoContrato} checklistMarcado={checklistMarcado} onClose={() => setKitsDe(null)} />}
      {adicionando && <AdicionarServico competencia={competencia} contrato={contrato} itensContrato={itensDoContrato} onClose={() => setAdicionando(false)} />}
      {editando && <ServicoEditor competencia={competencia} contrato={contrato} servico={editando} checklistMarcado={checklistMarcado} itens={[...itemPorId.values()].filter((i) => i.contrato === contrato && i.codigo_produto === editando.codigo_produto && (i.status === 'ATIVO' || i.status === 'SUSPENSO'))} onClose={() => setEditando(null)} />}
    </div>
  )
}

/** Contrato que nunca teve faturamento: pergunta se o serviço faturado não é de implantação e guarda a resposta. */
function ConsultaImplantacao({ competencia, contrato, consulta, podeEditar }: { competencia: string; contrato: string; consulta: FatContratoNuncaFaturou; podeEditar: boolean }) {
  const qc = useQueryClient()
  const toast = useToast()
  const [nota, setNota] = useState(consulta.nota ?? '')
  const responde = useMutation({
    mutationFn: (v: boolean | null) => responderImplantacao(competencia, contrato, v, nota.trim() || null),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ['fat', 'nunca-faturaram'] }); toast('Resposta registrada') },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  const aberta = consulta.implantacao == null
  return (
    <div className={cn('space-y-2 rounded-lg border p-3 text-[12.5px]', aberta ? 'border-orange-200 bg-orange-50 text-orange-900' : 'border-ink-100 bg-white text-ink-700')}>
      <p><b>Este contrato nunca teve faturamento.</b> Serviço(s) faturado(s): {consulta.servicos ?? '—'}. {aberta ? 'Confirme: o serviço faturado é de implantação?' : <>Resposta: <b>{consulta.implantacao ? 'é implantação' : 'não é implantação (faturamento normal)'}</b>{consulta.respondido_por ? ' · ' + consulta.respondido_por : ''}{consulta.respondido_em ? ' em ' + new Date(consulta.respondido_em).toLocaleDateString('pt-BR') : ''}.</>}</p>
      {podeEditar && (
        <div className="flex flex-wrap items-center gap-2">
          <Input value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Observação (opcional)" className="w-64" aria-label="Observação da consulta" />
          <Button size="sm" variant={consulta.implantacao === true ? 'primary' : 'secondary'} loading={responde.isPending} onClick={() => responde.mutate(true)}>Sim, é implantação</Button>
          <Button size="sm" variant={consulta.implantacao === false ? 'primary' : 'secondary'} loading={responde.isPending} onClick={() => responde.mutate(false)}>Não, é faturamento normal</Button>
          {!aberta && <Button size="sm" variant="ghost" loading={responde.isPending} onClick={() => responde.mutate(null)}>Reabrir consulta</Button>}
        </div>
      )}
    </div>
  )
}

/** Edita o serviço em todas as unidades ativas do contrato: só os campos que você mexer são enviados. */
function ServicoEditor({ competencia, contrato, servico, itens, checklistMarcado = false, onClose }: { competencia: string; contrato: string; servico: FatContratoServico; itens: FatItem[]; checklistMarcado?: boolean; onClose: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const kitPorUnidade = servico.modo === 'POR KIT'   // os kits são do contrato (botão Kits): valor e quantidade não se editam em massa aqui
  const NUMS = NUM.filter((k) => !(kitPorUnidade && (k === 'kit_qtd' || k === 'kit_valor')))
  const inicial = useMemo(() => ({ modo: servico.modo ?? '', ...Object.fromEntries(NUMS.map((k) => [k, texto((servico.preco ?? {})[k])])) } as Record<string, string>), [servico, kitPorUnidade])
  const [f, setF] = useState<Record<string, string>>(inicial)
  const excecao0 = itens.some((i) => !!i.faixa_por_unidade)
  const [excecao, setExcecao] = useState(excecao0)
  const catalogo = useCatalogoServicos()
  const [cod, setCod] = useState(servico.codigo_produto ?? '')
  const [nome, setNome] = useState(servico.produto ?? '')   // exceção: a regra é somar as placas das unidades do contrato
  const [sobrescreve, setSobrescreve] = useState(false)
  const faixaModo0: FaixaModo = servico.preco?.faixa_modo === 'ADICIONAL' ? 'ADICIONAL' : 'SUBSTITUI'
  const [faixaModo, setFaixaModo] = useState<FaixaModo>(faixaModo0)
  const faixa10 = !!servico.preco?.faixa1_por_placa
  const [faixa1, setFaixa1] = useState(faixa10)
  const [descPct, setDescPct] = useState(servico.preco?.desconto_pct == null ? '' : String(Math.round(Number(servico.preco.desconto_pct) * 10000) / 100))
  const [descIni, setDescIni] = useState(texto(servico.preco?.desconto_inicio))
  const [descFim, setDescFim] = useState(texto(servico.preco?.desconto_fim))
  const [status, setStatus] = useState('')
  const [inativos, setInativos] = useState(false)
  // Itens do serviço com preços diferentes entre si (ex.: 3 kits sem custo + 2 kits a R$ 630 na mesma unidade) ou mais de um item na mesma unidade:
  // aplicar um preço só em todos eles apaga essa diferença e soma o valor uma vez por item. O preço fica travado até o usuário confirmar.
  const assinatura = (i: FatItem) => JSON.stringify([i.valor_fixo, i.placa_fixo, i.kit_valor, kitPorUnidade ? null : i.kit_qtd, i.fx1_qtd, i.fx1_valor, i.fx2_qtd, i.fx2_valor, i.fx3_qtd, i.fx3_valor, i.fx4_qtd, i.fx4_valor, i.fx5_qtd, i.fx5_valor])
  const porUnidade = new Map<number | null, number>()
  for (const i of itens) porUnidade.set(i.cod_unidade, (porUnidade.get(i.cod_unidade) ?? 0) + 1)
  const duplicados = [...porUnidade.values()].some((n) => n > 1)
  const comPreco = (i: FatItem) => i.fx1_valor != null || i.valor_fixo != null || i.placa_fixo != null || i.kit_valor != null
  // na regra (soma) as unidades sem preço só entram na soma: não contam como “preço diferente”
  // itens sem preço não contam como “diferentes”: ao salvar, recebem o preço do serviço (ver semPreco)
  const diferentes = new Set(itens.filter(comPreco).map(assinatura)).size > 1
  // itens com modo diferente do serviço (ex.: 3 itens PLACA-FIXO num serviço PLACA-FAIXA) não entram no cálculo do serviço: ao salvar, todos passam ao modo do serviço
  const modosDoServico = [...new Set(itens.filter((i) => (i.modo ?? '') !== (servico.modo ?? '')).map((i) => i.modo ?? '—'))]
  const modoDiferente = itens.filter((i) => (i.modo ?? '') !== (servico.modo ?? '')).length
  const semPreco = itens.filter((i) => !i.soma_grupo && i.modo === servico.modo && ((i.modo === 'PLACA-FIXO' && !((i.placa_fixo ?? 0) > 0)) || (i.modo === 'VALOR FIXO' && !((i.valor_fixo ?? 0) > 0)))).length
  const travado = (duplicados || diferentes) && !sobrescreve && !(excecao !== excecao0)
  useEffect(() => { setF(inicial) }, [inicial])
  const set = (k: string, v: string) => setF((x) => ({ ...x, [k]: v }))

  const salvar = useMutation({
    mutationFn: async () => {
      const campos: Record<string, unknown> = {}
      if (f.modo !== inicial.modo || (modoDiferente > 0 && f.modo)) campos.modo = f.modo || null   // modo misto: unifica todos os itens no modo escolhido
      if (faixaModo !== faixaModo0 && !travado) campos.faixa_modo = faixaModo
      if (faixa1 !== faixa10 && !travado) campos.faixa1_por_placa = faixa1
      if (!travado) for (const k of NUMS) if (f[k] !== inicial[k] || ((semPreco > 0 || modoDiferente > 0) && f[k] !== '')) campos[k] = num(f[k])   // com itens sem preço, o preço do serviço vai para todos
      const p0 = servico.preco?.desconto_pct == null ? '' : String(Math.round(Number(servico.preco.desconto_pct) * 10000) / 100)
      if (descPct !== p0) campos.desconto_pct = num(descPct) == null ? null : (num(descPct) as number) / 100
      if (descIni !== texto(servico.preco?.desconto_inicio)) campos.desconto_inicio = descIni || null
      if (descFim !== texto(servico.preco?.desconto_fim)) campos.desconto_fim = descFim || null
      if (status) campos.status = status
      if (cod.trim().toUpperCase() !== (servico.codigo_produto ?? '')) campos.codigo_produto = cod.trim().toUpperCase() || null
      if (nome.trim() !== (servico.produto ?? '')) campos.produto = nome.trim() || null
      const mudouExcecao = excecao !== excecao0
      if (mudouExcecao) { campos.faixa_por_unidade = excecao; if (excecao) for (const k of NUMS) campos[k] = num(f[k]) }   // ligando a exceção, cada unidade recebe o preço
      if (!Object.keys(campos).length) throw new Error('Nenhuma alteração a salvar.')
      const n = await atualizarServicoContrato(contrato, servico.codigo_produto, campos, null, inativos ? null : ['ATIVO', 'SUSPENSO'])
      await recalcular(competencia)
      return n
    },
    onSuccess: async (n) => { await invalidarFaturamento(qc); toast(checklistMarcado ? `Serviço alterado em ${n} item(ns); o contrato já está resolvido e o cálculo dele NÃO foi refeito (destrave o contrato para recalcular)` : `Serviço alterado em ${n} item(ns) do contrato e faturamento recalculado`); onClose() },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })

  return (
    <Modal open onClose={onClose} size="lg" title={`Serviço ${servico.codigo_produto ?? ''} · contrato ${contrato}`}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" loading={salvar.isPending} onClick={() => salvar.mutate()}>Salvar e recalcular</Button></>}>
      <div className="space-y-4 text-[13px]">
        {checklistMarcado && <p className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-amber-900"><b>Este contrato já foi resolvido.</b> A alteração grava no cadastro, mas o valor calculado dele fica como está. Para recalcular, destrave o contrato e calcule de novo.</p>}
        <p className="text-ink-600">{servico.produto}. A alteração vale para <b>{servico.itens_ativos}</b> item(ns) ativo(s){servico.itens_suspensos > 0 && <> e <b>{servico.itens_suspensos}</b> suspenso(s)</>} em <b>{servico.unidades}</b> unidade(s), com <b>{servico.placas}</b> placas somadas. Só os campos que você mudar são enviados; os demais ficam como estão em cada unidade.</p>
        {modoDiferente > 0 && <p className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-amber-900"><b>{modoDiferente} item(ns) deste serviço estão com outro modo ({modosDoServico.join(', ')})</b> e não entram na cobrança como {servico.modo}: por isso as placas deles ficam fora do cálculo. Ao salvar, <b>todos os itens passam a {f.modo || servico.modo}</b> com o preço abaixo.</p>}
        {semPreco > 0 && !travado && <p className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-amber-900"><b>{semPreco} item(ns) deste serviço estão sem preço</b> e não cobram. Ao salvar, o preço abaixo vale para <b>todas as unidades</b> do serviço.</p>}
        <div className="grid gap-3 sm:grid-cols-3">
          <CampoServico codigo={cod} nome={nome} catalogo={catalogo} onChange={(c, n) => { setCod(c); setNome(n) }} />
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Modo de cobrança"><Select value={f.modo ?? ''} onChange={(e) => set('modo', e.target.value)}><option value="">—</option>{MODOS.map((m) => <option key={m}>{m}</option>)}</Select></Field>
          <Field label="Status de todos os itens" hint="Deixe em “Manter” para não mudar."><Select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Manter</option>{['ATIVO', 'INATIVO'].map((s) => <option key={s}>{s}</option>)}</Select></Field>
        </div>
        <div>
          <h3 className="mb-1 text-[12px] font-semibold uppercase tracking-wide text-ink-500">Preço do modo {f.modo || '—'}</h3>
          {(duplicados || diferentes) && (
            <div className="mb-3 space-y-2 rounded-lg border border-orange-200 bg-orange-50 p-3 text-[12.5px] text-orange-900">
              <p><b>Atenção:</b> este serviço tem {itens.length} itens ativos{duplicados ? ' e há mais de um item na mesma unidade' : ''}{diferentes ? ', com preços diferentes entre si' : ''}. Um preço único aplicado aqui vale para <b>cada item</b> e o valor é somado por item (2 itens × R$ 420 = R$ 840), apagando a diferença entre eles.</p>
              <ul className="list-disc pl-5">{itens.map((i) => <li key={i.id}>{i.unidade ?? i.cod_unidade}: {resumoPreco(i.modo, i as unknown as Record<string, unknown>)}</li>)}</ul>
              <p>Corrija cada item pelo lápis em <b>Linhas do contrato</b>. Se mesmo assim quiser o mesmo preço em todos, marque abaixo.</p>
              <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-brand-600" checked={sobrescreve} onChange={(e) => setSobrescreve(e.target.checked)} />Aplicar o mesmo preço em todos os {itens.length} itens</label>
            </div>
          )}
          <PrecoPorModo modo={f.modo ?? ''} valor={(k) => f[k] ?? ''} onChange={set} faixaModo={faixaModo} onFaixaModo={setFaixaModo} faixa1PorPlaca={faixa1} onFaixa1PorPlaca={setFaixa1} bloqueado={travado} kitPorUnidade={kitPorUnidade && (f.modo ?? '') === 'POR KIT'} />
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Desconto (%)"><Input inputMode="decimal" value={descPct} onChange={(e) => setDescPct(e.target.value)} /></Field>
          <Field label="Desconto desde"><Input type="date" value={descIni} onChange={(e) => setDescIni(e.target.value)} /></Field>
          <Field label="Desconto até"><Input type="date" value={descFim} onChange={(e) => setDescFim(e.target.value)} /></Field>
        </div>
        {f.modo === 'PLACA-FAIXA' && (
          <div className="space-y-2 rounded-lg bg-brand-50 p-3">
            <p><b>Regra:</b> a faixa vale para a <b>soma das placas</b> de todas as unidades do contrato neste serviço ({servico.placas} placas hoje); cobra uma vez e o preço fica em um único item.</p>
            <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5 size-4 accent-brand-600" checked={excecao} onChange={(e) => setExcecao(e.target.checked)} />
              <span><b>Exceção:</b> cobrar <b>cada unidade pela própria faixa</b> (não somar as placas). O preço é copiado para todas as unidades.</span></label>
          </div>
        )}
        <label className="flex items-center gap-2"><input type="checkbox" className="size-4 accent-brand-600" checked={inativos} onChange={(e) => setInativos(e.target.checked)} />Aplicar também aos itens inativos deste serviço no contrato ({servico.itens_total - servico.itens_ativos - servico.itens_suspensos})</label>
      </div>
    </Modal>
  )
}

async function exportar(lista: Array<{ t: FatContratoTotal; c?: FatContrato; a?: FatAndamentoLinha }>, competencia: string) {
  await exportarXlsxAbas(`profin-contratos-${competencia.slice(0, 7)}`, [aba('Contratos', lista, [
    { titulo: 'Contrato', valor: ({ t }) => t.contrato }, { titulo: 'Cliente', valor: ({ c }) => c?.cliente, largura: 36 }, { titulo: 'Etapa', valor: ({ c }) => c?.etapa },
    { titulo: 'Unidades ativas', valor: ({ t }) => t.unidades }, { titulo: 'Placas somadas', valor: ({ t }) => t.placas }, { titulo: 'Serviços ativos', valor: ({ t }) => t.servicos },
    { titulo: 'Itens ativos', valor: ({ t }) => t.itens_ativos }, { titulo: 'Multas - placas monitoradas', valor: ({ t }) => t.multas_placas ?? '' }, { titulo: 'Multas - indicações de condutor', valor: ({ t }) => t.multas_indicacoes ?? '' }, { titulo: 'Valor calculado', valor: ({ c }) => c?.valor_novo }, { titulo: 'Referência', valor: ({ c }) => c?.valor_referencia },
    { titulo: 'Diferença', valor: ({ c }) => c?.diferenca_referencia },
    { titulo: 'Resolvido', valor: ({ a }) => (a?.conferido ? 'Sim' : 'Não') }, { titulo: 'Valores manuais pendentes', valor: ({ c }) => c?.pendentes_manuais },
  ])])
}

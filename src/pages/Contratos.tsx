import { useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router-dom'
import { FileUp, Plus, Search, Table2 } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { marcarEnviadoOmie, SINAL_CONTRATO, useContratosEnvio, useContratosLista, type ContratoLinha, type SituacaoContrato } from '@/data/contratosCad'
import { useToast } from '@/components/Toast'
import { Badge, Button, Card, Empty, ErrorState, Input, MenuBotao, PageHeader, Segmented, Select, Spinner, td, th } from '@/components/ui'
import { brl, cn, dateBR, int } from '@/lib/format'
import { usePersistentState } from '@/lib/usePersistentState'
import { FichaContrato } from '@/features/contratos/FichaContrato'
import { ExportarOmie } from '@/features/contratos/ExportarOmie'
import { ExportarContratos } from '@/features/contratos/ExportarContratos'
import { ImportarServicosOmie } from '@/features/contratos/ImportarServicosOmie'
import { ImportarCadastroEmpresas } from '@/features/empresa/ImportarCadastroEmpresas'
import { PadroesOmieModal } from '@/features/contratos/DadosOmie'
import { EnviosOmieModal } from '@/features/contratos/EnviosOmie'
import { ResolverPendenciasModal, useFilasPendencias } from '@/features/pendencias/ResolverPendencias'
import { invalidarContrato } from '@/data/invalidar'

type Filtro = '' | SituacaoContrato
type Ordem = 'numero' | 'cliente' | 'vigencia' | 'valor'
const TOM: Record<SituacaoContrato, 'ok' | 'warn' | 'neutral'> = { Ativo: 'ok', Suspenso: 'warn', Cancelado: 'neutral' }
export const fmtCnpj = (c: string | null | undefined) => { const d = (c ?? '').replace(/\D/g, ''); return d.length === 14 ? d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5') : d.length === 11 ? d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : (c ?? '') }

/** Todos os contratos (ativos, suspensos, cancelados), numa lista limpa. Clicar abre a ficha completa do contrato. */
export default function Contratos() {
  const { can } = useAuth()
  const lista = useContratosLista()
  const [params, setParams] = useSearchParams()
  const [situacao, setSituacao] = usePersistentState<Filtro>('contratos.situacao', 'Ativo')
  const [busca, setBusca] = usePersistentState('contratos.busca', '')
  const [soApont, setSoApont] = usePersistentState('contratos.apontamentos', false)
  const [ordem, setOrdem] = usePersistentState<Ordem>('contratos.ordem', 'numero')
  const [limite, setLimite] = useState(100)
  const [exportando, setExportando] = useState(false)
  const [exportandoDados, setExportandoDados] = useState(false)
  const [importando, setImportando] = useState(false)
  const [cadastrando, setCadastrando] = useState(false)
  const [padroesAberto, setPadroesAberto] = useState(false)
  const [enviosAberto, setEnviosAberto] = useState(false)
  const [resolvendo, setResolvendo] = useState(false)
  const [envioFiltro, setEnvioFiltro] = usePersistentState<'' | 'pendente' | 'enviado'>('contratos.omie', '')
  const [soValidar, setSoValidar] = usePersistentState('contratos.validar', false)
  const [sel, setSel] = useState<Set<string>>(new Set())
  const qc = useQueryClient()
  const toast = useToast()
  const envio = useContratosEnvio()
  const porEnvio = useMemo(() => new Map((envio.data ?? []).map((e) => [e.numero, e] as const)), [envio.data])
  const validarN = (n: string) => { const e = porEnvio.get(n); return (e?.validar_servicos ?? 0) + (e?.validar_cliente ? 1 : 0) }
  const aberto = params.get('abrir')
  // preserva os outros parâmetros (ex.: ?cliente= do painel do cliente)
  const abre = (numero: string | null) => setParams((p) => {
    const n = new URLSearchParams(p)
    if (numero) n.set('abrir', numero); else n.delete('abrir')
    return n
  }, { replace: false })

  const todos = lista.data ?? []
  const pendencias = useFilasPendencias(todos)
  const cont = useMemo(() => ({ Ativo: todos.filter((c) => c.situacao === 'Ativo').length, Suspenso: todos.filter((c) => c.situacao === 'Suspenso').length, Cancelado: todos.filter((c) => c.situacao === 'Cancelado').length }), [todos])
  const vista = useMemo(() => {
    const q = busca.trim().toLowerCase(); const qd = q.replace(/\D/g, '')
    const f = todos.filter((c) => (!situacao || c.situacao === situacao) && (!soApont || c.sinais.length > 0) && (!soValidar || validarN(c.numero) > 0)
      && (!envioFiltro || (envioFiltro === 'pendente' ? porEnvio.get(c.numero)?.origem === 'profin' && !porEnvio.get(c.numero)?.omie_planilha_em : !!porEnvio.get(c.numero)?.omie_planilha_em))
      && (!q || c.numero.toLowerCase().includes(q) || (c.cliente ?? '').toLowerCase().includes(q) || (qd.length >= 3 && c.cnpj.includes(qd)) || c.empresas.some((e) => String(e) === q)))
    const val = (c: ContratoLinha): string | number => ordem === 'cliente' ? (c.cliente ?? '').toLowerCase() : ordem === 'vigencia' ? (c.vigencia_final ?? '') : ordem === 'valor' ? (c.valor_calculado ?? 0) : c.numero
    return [...f].sort((a, b) => { const x = val(a), y = val(b); const r = typeof x === 'number' ? x - (y as number) : String(x).localeCompare(String(y), 'pt-BR', { numeric: true }); return ordem === 'valor' ? -r : r })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [todos, situacao, busca, soApont, ordem, soValidar, envioFiltro, porEnvio])
  const pendentes = useMemo(() => todos.filter((c) => porEnvio.get(c.numero)?.origem === 'profin' && !porEnvio.get(c.numero)?.omie_planilha_em).length, [todos, porEnvio])
  const aValidar = useMemo(() => todos.filter((c) => validarN(c.numero) > 0).length, [todos, porEnvio])
  // seleção: o que está marcado vai para a planilha do Omie; sem nada marcado, vai a lista inteira (com os filtros)
  const marcados = useMemo(() => { const existe = new Set(todos.map((c) => c.numero)); return [...sel].filter((n) => existe.has(n)) }, [sel, todos])
  const numerosOmie = marcados.length ? marcados : vista.map((c) => c.numero)
  const exportaveis = useMemo(() => (marcados.length ? todos.filter((c) => marcados.includes(c.numero)) : vista), [marcados, todos, vista])
  const todosMarcados = vista.length > 0 && vista.every((c) => sel.has(c.numero))
  const alterna = (n: string) => setSel((s) => { const x = new Set(s); if (x.has(n)) x.delete(n); else x.add(n); return x })
  const marcaTodos = () => setSel((s) => { const x = new Set(s); if (todosMarcados) vista.forEach((c) => x.delete(c.numero)); else vista.forEach((c) => x.add(c.numero)); return x })
  const marcarEnvio = async (enviado: boolean) => {
    try { const n = await marcarEnviadoOmie(marcados, enviado); await invalidarContrato(qc); toast(enviado ? `${int(n)} contrato(s) marcado(s) como enviados ao Omie` : `${int(n)} contrato(s) voltaram para pendentes de envio`) }
    catch (e) { toast(e instanceof Error ? e.message : 'Não foi possível marcar', 'error') }
  }

  return (
    <div>
      <PageHeader title="Contratos" subtitle="Todos os contratos do Omie e os cadastrados aqui. Clique em um contrato para ver a ficha completa."
        actions={<div className="flex flex-wrap gap-2">
          <Button onClick={() => setExportandoDados(true)} disabled={!exportaveis.length} title="Exporta em Excel as informações que você escolher (índice e tipo de renovação, datas, valores, faturamento…) dos contratos marcados ou, sem marcação, da lista atual"><Table2 className="size-4" aria-hidden />Exportar dados{marcados.length ? ` (${int(marcados.length)} marcados)` : ''}</Button>
          {can('importar') && <>
          <MenuBotao rotulo="Omie" itens={[
            { rotulo: 'Lançar clientes e serviços do Omie', descricao: 'Do relatório Contratos por Serviço', onClick: () => setImportando(true) },
            { rotulo: 'Preencher cadastro das empresas', descricao: 'Com a exportação Clientes e Fornecedores', onClick: () => setCadastrando(true) },
            { rotulo: 'Padrões do Omie', descricao: 'Categoria, conta, tributação e envios', onClick: () => setPadroesAberto(true) },
            { rotulo: 'Envios ao Omie', descricao: 'O que já foi gerado e confirmado', onClick: () => setEnviosAberto(true) },
          ]} />
          <Button onClick={() => setResolvendo(true)} title="Percorre as pendências dos dados das empresas e dos contratos, um cartão por vez">Resolver pendências{pendencias.total > 0 && <Badge tone="info">{int(pendencias.total)}</Badge>}</Button>
          <Button onClick={() => setExportando(true)} disabled={!numerosOmie.length} title="Gera a planilha de importação de contratos do Omie com os contratos marcados (ou, sem marcação, os desta lista)"><FileUp className="size-4" aria-hidden />Gerar planilha para o Omie{marcados.length ? ` (${int(marcados.length)} marcados)` : ''}</Button>
          <Link to="/contratos/novo"><Button variant="primary"><Plus className="size-4" aria-hidden />Cadastrar novo contrato</Button></Link>
          </>}
        </div>} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Segmented<Filtro> ariaLabel="Situação do contrato" value={situacao} onChange={(v) => { setSituacao(v); setLimite(100) }}
          options={[{ value: 'Ativo', label: `Ativos (${int(cont.Ativo)})` }, { value: 'Suspenso', label: `Suspensos (${int(cont.Suspenso)})` }, { value: 'Cancelado', label: `Cancelados (${int(cont.Cancelado)})` }, { value: '', label: `Todos (${int(todos.length)})` }]} />
        <div className="relative"><Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-ink-400" aria-hidden /><Input value={busca} onChange={(e) => { setBusca(e.target.value); setLimite(100) }} placeholder="Contrato, cliente, CNPJ ou código da empresa" className="w-80 pl-8" aria-label="Buscar contrato" /></div>
        <Select value={envioFiltro} onChange={(e) => { setEnvioFiltro(e.target.value as '' | 'pendente' | 'enviado'); setLimite(100) }} className="w-60" aria-label="Envio ao Omie"><option value="">Omie: todos</option><option value="pendente">Criados no ProFin, pendentes de envio ({int(pendentes)})</option><option value="enviado">Marcados como enviados ao Omie</option></Select>
        <label className="flex items-center gap-2 text-[13px] text-ink-700"><input type="checkbox" className="size-4 accent-brand-600" checked={soValidar} onChange={(e) => { setSoValidar(e.target.checked); setLimite(100) }} />Validar cadastro ({int(aValidar)})</label>
        <label className="flex items-center gap-2 text-[13px] text-ink-700"><input type="checkbox" className="size-4 accent-brand-600" checked={soApont} onChange={(e) => { setSoApont(e.target.checked); setLimite(100) }} />Só com apontamentos</label>
        <Select value={ordem} onChange={(e) => setOrdem(e.target.value as Ordem)} className="ml-auto w-44" aria-label="Ordenar por"><option value="numero">Ordenar: contrato</option><option value="cliente">Ordenar: cliente</option><option value="vigencia">Ordenar: vigência final</option><option value="valor">Ordenar: maior valor</option></Select>
      </div>
      {marcados.length > 0 && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-brand-100 bg-brand-25 px-3 py-2 text-[13px]">
          <b>{int(marcados.length)}</b> contrato(s) marcado(s)
          <Button size="sm" onClick={() => setSel(new Set())}>Limpar marcação</Button>
          {can('importar') && <><Button size="sm" onClick={() => void marcarEnvio(true)}>Marcar como enviados ao Omie</Button><Button size="sm" onClick={() => void marcarEnvio(false)}>Voltar para pendentes</Button></>}
        </div>
      )}
      <Card className="overflow-hidden">
        {lista.isLoading ? <Spinner /> : lista.isError ? <ErrorState error={lista.error} retry={() => void lista.refetch()} /> : !vista.length ? <Empty title="Nenhum contrato neste filtro">Mude o filtro ou cadastre um contrato novo.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead><tr className="border-b border-ink-100 bg-brand-25">
                <th className={cn(th, 'w-8')}><input type="checkbox" className="size-4 accent-brand-600" checked={todosMarcados} onChange={marcaTodos} aria-label="Marcar todos os contratos da lista" title="Marcar todos da lista" /></th><th className={th}>Contrato</th><th className={th}>Cliente</th><th className={th}>Status</th><th className={th}>Vigência</th><th className={cn(th, 'text-right')} title="Calculado pelos serviços e cobranças no último mês calculado">Valor calculado</th><th className={cn(th, 'text-right')} title="Serviços do contrato · unidades vinculadas">Serviços · unid.</th><th className={th}>Pendências</th>
              </tr></thead>
              <tbody>{vista.slice(0, limite).map((c) => (
                <tr key={c.numero} onClick={() => abre(c.numero)} className="cursor-pointer border-b border-ink-100 hover:bg-brand-25" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') abre(c.numero) }}>
                  <td className={td} onClick={(e) => e.stopPropagation()}><input type="checkbox" className="size-4 accent-brand-600" checked={sel.has(c.numero)} onChange={() => alterna(c.numero)} aria-label={`Marcar o contrato ${c.numero}`} /></td>
                  <td className={cn(td, 'tabular font-medium')}>{c.numero}{porEnvio.get(c.numero)?.origem === 'profin' && (porEnvio.get(c.numero)?.omie_planilha_em ? <Badge tone="ok" className="ml-1.5" title={`Marcado como enviado ao Omie em ${dateBR(porEnvio.get(c.numero)?.omie_planilha_em ?? '')}`}>Enviado ao Omie</Badge> : <Badge tone="info" className="ml-1.5" title="Criado no ProFin e ainda não enviado ao Omie">Pendente no Omie</Badge>)}</td>
                  <td className={cn(td, 'max-w-72')} title={c.cliente ?? undefined}><div className="truncate">{c.cliente ?? '—'}</div><div className="tabular text-[11.5px] text-ink-500">{fmtCnpj(c.cnpj)}</div></td>
                  <td className={td}><Badge tone={TOM[c.situacao]}>{c.situacao}</Badge></td>
                  <td className={cn(td, 'tabular whitespace-nowrap text-ink-600')}>{c.vigencia_inicial ? dateBR(c.vigencia_inicial) : '—'} → {c.vigencia_final ? dateBR(c.vigencia_final) : '—'}</td>
                  <td className={cn(td, 'tabular text-right')} title={c.valor_mensal ? `Valor no Omie (referência): ${brl(c.valor_mensal)}` : undefined}>{c.valor_calculado != null ? brl(c.valor_calculado) : '—'}</td>
                  <td className={cn(td, 'tabular text-right text-ink-600')}>{int(c.qtd_servicos)} · {int(c.qtd_unidades)}</td>
                  <td className={td}>{validarN(c.numero) > 0 && <Badge tone="warn" className="mr-1" title="Há itens do cadastro lançados por importação para conferir: abra o contrato">Validar ({int(validarN(c.numero))})</Badge>}{c.sinais.length ? <div className="inline-flex flex-wrap gap-1">{c.sinais.slice(0, 1).map((s) => <Badge key={s} tone="info" title={SINAL_CONTRATO[s].dica}>{SINAL_CONTRATO[s].rotulo}</Badge>)}{c.sinais.length > 1 && <Badge tone="neutral" title={c.sinais.slice(1).map((s) => SINAL_CONTRATO[s].rotulo).join(' · ')}>+{c.sinais.length - 1}</Badge>}</div> : <span className="text-ink-300">—</span>}</td>
                </tr>))}</tbody>
            </table>
            {vista.length > limite && <div className="p-3 text-center"><Button size="sm" onClick={() => setLimite((l) => l + 200)}>Mostrar mais ({int(vista.length - limite)} restantes)</Button></div>}
          </div>
        )}
      </Card>
      {exportando && <ExportarOmie numeros={numerosOmie} onClose={() => setExportando(false)} />}
      {exportandoDados && <ExportarContratos contratos={exportaveis} envio={porEnvio} onClose={() => setExportandoDados(false)} />}
      {importando && <ImportarServicosOmie onClose={() => setImportando(false)} />}
      {cadastrando && <ImportarCadastroEmpresas onClose={() => setCadastrando(false)} />}
      {padroesAberto && <PadroesOmieModal onClose={() => setPadroesAberto(false)} />}
      {resolvendo && <ResolverPendenciasModal contratos={todos} onAbrirContrato={abre} onClose={() => setResolvendo(false)} />}
      {enviosAberto && <EnviosOmieModal onClose={() => setEnviosAberto(false)} />}
      {aberto && <FichaContrato numero={aberto} podeEditar={can('importar')} podeExcluir={can('configurar')} onAbrir={abre} onClose={() => abre(null)} />}
    </div>
  )
}

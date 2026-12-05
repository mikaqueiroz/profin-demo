import { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowUpRight, Pencil, Plus, Trash2 } from 'lucide-react'
import { useMultaFidelidade } from '@/data/contratoExtras'
import { AditivosAba } from './AditivosAba'
import { aplicarServicosContrato, atualizarContrato, excluirContrato, removerServicoContrato, resolverValidar, salvarServicoContrato, useApontamentosContrato, useBloqueiosExclusao, useFichaContrato, useRevisoesApontamento, useValidarContrato, type FichaContrato, type ServicoFicha, type SituacaoContrato } from '@/data/contratosCad'
import { atualizarServicoContrato, desvincularEmpresaDoContrato, recalcular, resolverContrato, TIPOS_PROJETO, useFatAndamento, useFatContratoServicos, useFatItens } from '@/data/faturamentoCalc'
import { useAnuaisContratos } from '@/data/anuais'
import { ContratoEditor as ContratoAnualEditor } from '@/pages/ContratosAnuais'
import { useRenovacaoDrawer } from '@/features/renovacao/shared'
import { Badge, Button, Field, Input, Modal, Recolhivel, Select, Spinner } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { brl, cn, competenciaLabel, dateBR, int } from '@/lib/format'
import { ApontamentosAba, type DestinoCorrecao } from './ApontamentosAba'
import { AtualizacoesAba } from './AtualizacoesAba'
import { erroServico, formDoServico, payloadServico, ServicoContratoForm, servicoVazio, type ServicoForm } from './ServicoContratoForm'
import { rotaCalculo, rotaDescontos, rotaAnuais } from '@/lib/rotas'
import { invalidarConcessao, invalidarContrato, invalidarFaturamento } from '@/data/invalidar'
import { useAuth } from '@/auth/AuthProvider'
import { ConcessaoForm } from '@/features/concessao/ConcessaoForm'
import { ServicosDaUnidade } from '@/features/faturamento/ServicosDaUnidade'
import { VincularUnidadesContrato } from './VincularUnidadesContrato'
import { faltaParaOmie, useEmpresa } from '@/data/empresas'
import { EmpresaCadastro } from '@/features/empresa/EmpresaCadastro'
import { DesvincularUnidade } from '@/features/faturamento/DesvincularUnidade'
import { CancelarServicoModal, ServicosCancelados, type AlvoCancelamento } from './CancelarServico'
import { DadosOmieCard, DatasContratoCard, ExcecaoOmieModal } from './DadosOmie'
import { EmpresaUnificadaAba } from './EmpresaUnificada'
import { confirmar } from '@/components/Dialogo'

type Aba = 'resumo' | 'empresa' | 'servicos' | 'unidades' | 'renovacao' | 'aditivos' | 'faturamento' | 'atualizacoes' | 'apontamentos'
const TOM: Record<SituacaoContrato, 'ok' | 'warn' | 'neutral'> = { Ativo: 'ok', Suspenso: 'warn', Cancelado: 'neutral' }
const cnpjFmt = (c: string | null | undefined) => { const d = (c ?? '').replace(/\D/g, ''); return d.length === 14 ? d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5') : d.length === 11 ? d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : (c ?? '') }
const dec = (s: string) => { const t = s.trim().replace(',', '.'); if (t === '') return null; const n = Number(t); return Number.isFinite(n) ? n : null }

function precoTexto(s: ServicoFicha): string {
  const p = (s.preco ?? {}) as Record<string, number | null | string>; const n = (k: string) => (typeof p[k] === 'number' ? (p[k] as number) : null)
  if (s.modo === 'POR KIT') return s.kits.length ? s.kits.map((k) => (k.isento ? `${int(k.qtd)} isento(s)` : `${int(k.qtd)} × ${brl(k.valor)}`)).join(' · ') : '—'
  if (s.modo === 'VALOR FIXO') return n('valor_fixo') ? brl(n('valor_fixo')) : '—'
  if (s.modo === 'PLACA-FIXO') return n('placa_fixo') ? `${brl(n('placa_fixo'))}/placa` : '—'
  if (s.modo === 'PLACA-FAIXA') { const f = [[n('fx1_qtd'), n('fx1_valor')], [n('fx2_qtd'), n('fx2_valor')]].filter(([q, v]) => q != null && v != null); return f.length ? f.map(([q, v], i) => `até ${q}: ${brl(v)}${i ? '/pl' : ''}`).join(' · ') : '—' }
  return s.modo === 'COLABORADOR' ? 'valor manual no ciclo' : '—'
}

function Dado({ rotulo, children, className, opcional }: { rotulo: string; children: React.ReactNode; className?: string; opcional?: boolean }) {
  if (opcional && !children) return null
  return <div className={className}><div className="text-[11px] font-semibold uppercase tracking-wide text-ink-500">{rotulo}</div><div className="mt-0.5 text-[13px] text-ink-800">{children || <span className="text-ink-300">—</span>}</div></div>
}

/** Ficha completa do contrato (pop-up): ligada ao código do Omie, ao CNPJ e aos códigos de empresa do Opslog; mostra divergências e apontamentos. */
export function FichaContrato({ numero, podeEditar, podeExcluir = false, onAbrir, onClose }: { numero: string; podeEditar: boolean; podeExcluir?: boolean; onAbrir: (n: string) => void; onClose: () => void }) {
  const ficha = useFichaContrato(numero)
  const [aba, setAba] = useState<Aba>('resumo')
  const apont = useApontamentosContrato(numero, aba === 'apontamentos')
  const rev = useRevisoesApontamento(numero)
  const [editarSinal, setEditarSinal] = useState(0)
  const f = ficha.data
  const revisados = new Set((rev.data ?? []).map((r) => r.tipo))
  const abertas = (f?.divergencias ?? []).filter((d) => !revisados.has(d.tipo))
  const nAlertas = abertas.filter((d) => d.gravidade === 'alerta').length
  // “Corrigir” nos apontamentos leva até onde se corrige (editar dados abre a edição na aba Resumo)
  const vaiPara = (d: DestinoCorrecao) => { if (d === 'editar') { setAba('resumo'); setEditarSinal((n) => n + 1) } else setAba(d) }
  const abas: Array<[Aba, string, React.ReactNode]> = [
    ['resumo', 'Resumo', null],
    ['empresa', 'Empresa e cobrança', null],
    ['servicos', 'Serviços', <span key="n" className="ml-1 text-ink-400">{f?.servicos.length ?? ''}</span>],
    ['unidades', 'Unidades', <span key="n" className="ml-1 text-ink-400">{f?.unidades.length ?? ''}</span>],
    ['renovacao', 'Renovação e descontos', null],
    ['aditivos', 'Aditivos', null],
    ['faturamento', 'Faturamento', null],
    ['atualizacoes', 'Atualizações', null],
    ['apontamentos', 'Apontamentos', nAlertas ? <Badge key="n" tone="warn" className="ml-1.5">{nAlertas}</Badge> : null],
  ]
  const empresas = useMemo(() => [...new Map((f?.unidades ?? []).map((u) => [u.cod_empresa, u.empresa] as const)).entries()], [f?.unidades])
  return (
    <Modal open onClose={onClose} size="xl" title={f ? `Contrato ${f.contrato.numero} · ${f.cliente?.nome_fantasia ?? f.cliente?.razao_social ?? ''}` : `Contrato ${numero}`}>
      {ficha.isLoading ? <Spinner /> : !f ? <p className="text-ink-500">Contrato não encontrado.</p> : (
        <div className="space-y-4 text-[13px]">
          <div className="flex flex-wrap items-center gap-2">
            {podeEditar ? <StatusSelect numero={f.contrato.numero} situacao={f.contrato.situacao} /> : <Badge tone={TOM[f.contrato.situacao]}>{f.contrato.situacao}</Badge>}
            <Badge tone="brand" title="Código do contrato no Omie">Omie {f.contrato.numero}</Badge>
            <Badge tone="neutral" title="CNPJ/CPF do cliente">{cnpjFmt(f.contrato.cnpj)}</Badge>
            {f.contrato.projeto_omie && <Badge tone="neutral" title="Projeto no Omie">{f.contrato.projeto_omie}</Badge>}
            {!empresas.length && <Badge tone="info" title="Sem empresa do Opslog vinculada a este contrato">sem empresa do Opslog</Badge>}
            {nAlertas > 0 && <button type="button" className="ml-auto" onClick={() => setAba('apontamentos')} title="Abrir os apontamentos para resolver"><Badge tone="warn">{nAlertas} apontamento(s)</Badge></button>}
          </div>
          <div role="tablist" className="flex flex-wrap gap-1 border-b border-ink-100">
            {abas.map(([k, rot, extra]) => <button key={k} role="tab" aria-selected={aba === k} onClick={() => setAba(k)} className={cn('-mb-px border-b-2 px-3 py-1.5 text-[12.5px] font-medium', aba === k ? 'border-brand-600 text-brand-700' : 'border-transparent text-ink-500 hover:text-ink-800')}>{rot}{extra}</button>)}
          </div>
          {aba === 'resumo' && <Resumo f={f} abertas={abertas} resolvidas={f.divergencias.length - abertas.length} onApontamentos={() => setAba('apontamentos')} abrirEdicao={editarSinal} podeEditar={podeEditar} podeExcluir={podeExcluir} onExcluido={onClose} />}
          {aba === 'empresa' && <EmpresaUnificadaAba cnpj={f.contrato.cnpj} numeroAtual={f.contrato.numero} onAbrir={onAbrir} cadastro={<EmpresaResumo cnpj={f.contrato.cnpj} podeEditar={podeEditar} recolhida />} />}
          {aba === 'servicos' && <Servicos f={f} podeEditar={podeEditar} />}
          {aba === 'unidades' && <Unidades f={f} podeEditar={podeEditar} />}
          {aba === 'renovacao' && <Renovacao f={f} podeEditar={podeEditar} />}
          {aba === 'aditivos' && <AditivosAba numero={f.contrato.numero} podeEditar={podeEditar} />}
          {aba === 'faturamento' && <Faturamento f={f} podeEditar={podeEditar} />}
          {aba === 'atualizacoes' && <AtualizacoesAba numero={f.contrato.numero} />}
          {aba === 'apontamentos' && <ApontamentosAba f={f} carregando={apont.isLoading} dados={apont.data} revisoes={rev.data ?? []} podeEditar={podeEditar} onIr={vaiPara} />}
        </div>
      )}
    </Modal>
  )
}

/** Cadastro da empresa (layout do Omie) visível na ficha do contrato: o que já está preenchido e o que ainda falta para o Omie. */
function EmpresaResumo({ cnpj, podeEditar, recolhida = false }: { cnpj: string; podeEditar: boolean; recolhida?: boolean }) {
  const q = useEmpresa(cnpj)
  const [aberta, setAberta] = useState(false)
  const [detalhe, setDetalhe] = useState(!recolhida)
  const e = q.data
  if (q.isLoading) return null
  if (!e) return null
  const falta = faltaParaOmie(e)
  const fone = [e.ddd_telefone && `(${e.ddd_telefone})`, e.telefone].filter(Boolean).join(' ')
  const endereco = [e.endereco, e.numero, e.complemento].filter(Boolean).join(', ')
  const cidade = [e.bairro, [e.cidade, e.estado].filter(Boolean).join('/'), e.cep ? `CEP ${e.cep.replace(/(\d{5})(\d{3})/, '$1-$2')}` : ''].filter(Boolean).join(' · ')
  return (
    <div className="space-y-2 rounded-xl border border-ink-100 p-3">
      {aberta && <EmpresaCadastro cnpj={cnpj} onClose={() => setAberta(false)} />}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-500">Empresa</span>
        {falta.length ? <Badge tone="info" title={`O Omie exige estes dados para cadastrar o cliente: ${falta.join(', ')}`}>falta {falta.length} p/ o Omie</Badge> : <Badge tone="ok">Completo para o Omie</Badge>}
        <span className="min-w-0 truncate text-[13px] text-ink-700">{e.nome_fantasia ?? e.razao_social}</span>
        <span className="ml-auto flex items-center gap-1">
          {recolhida && <Button size="sm" variant="ghost" onClick={() => setDetalhe((d) => !d)}>{detalhe ? 'Ocultar' : 'Ver cadastro'}</Button>}
          {podeEditar && <Button size="sm" onClick={() => setAberta(true)}><Pencil className="size-3.5" aria-hidden />Editar cadastro</Button>}
        </span>
      </div>
      {detalhe && <div className="grid gap-x-4 gap-y-2 sm:grid-cols-3">
        <Dado rotulo="Razão social">{e.razao_social}</Dado>
        <Dado rotulo="Nome fantasia">{e.nome_fantasia}</Dado>
        <Dado rotulo="Contato">{e.contato}</Dado>
        <Dado rotulo="Endereço" className="sm:col-span-2">{[endereco, cidade].filter(Boolean).join(' — ')}</Dado>
        <Dado rotulo="Telefone">{fone}</Dado>
        <Dado rotulo="E-mail(s)" className="sm:col-span-2">{e.email}</Dado>
        <Dado rotulo="Inscrição estadual / municipal">{[e.inscricao_estadual, e.inscricao_municipal].filter(Boolean).join(' / ')}</Dado>
      </div>}
    </div>
  )
}

function Resumo({ f, abertas, resolvidas, onApontamentos, abrirEdicao, podeEditar, podeExcluir, onExcluido }: { f: FichaContrato; abertas: FichaContrato['divergencias']; resolvidas: number; onApontamentos: () => void; abrirEdicao: number; podeEditar: boolean; podeExcluir: boolean; onExcluido: () => void }) {
  const [editando, setEditando] = useState(false)
  useEffect(() => { if (abrirEdicao > 0 && podeEditar) setEditando(true) }, [abrirEdicao, podeEditar])
  const [excluindo, setExcluindo] = useState(false)
  const c = f.contrato; const p = f.renovacao.perfil
  return (
    <div className="space-y-4">
      {abertas.length > 0 ? (
        <div className="space-y-1.5 rounded-xl border border-orange-200 bg-orange-50/60 p-3">
          <div className="flex items-center justify-between gap-2"><span className="text-[11px] font-semibold uppercase tracking-wide text-ink-500">Divergências e apontamentos</span><Button size="sm" onClick={onApontamentos}>Resolver</Button></div>
          {abertas.map((d) => <p key={d.tipo} className="flex gap-2"><Badge tone={d.gravidade === 'alerta' ? 'warn' : 'neutral'}>{d.gravidade === 'alerta' ? 'alerta' : 'info'}</Badge><span>{d.texto}</span></p>)}
        </div>
      ) : <p className="rounded-xl border border-ink-100 bg-brand-25 p-3 text-teal-800">{resolvidas > 0 ? `Nenhum apontamento em aberto (${resolvidas} resolvido(s)).` : 'Nenhuma divergência nos dados do contrato.'}</p>}
      <DatasContratoCard numero={c.numero} podeEditar={podeEditar} />
      <EmpresaResumo cnpj={c.cnpj} podeEditar={podeEditar} recolhida />
      <DadosOmieCard numero={c.numero} podeEditar={podeEditar} />
      <div className="flex items-start justify-between gap-3">
        <div className="grid flex-1 gap-4 sm:grid-cols-3">
          <Dado rotulo="Vigência">{c.vigencia_inicial ? dateBR(c.vigencia_inicial) : '—'} → {c.vigencia_final ? dateBR(c.vigencia_final) : '—'}</Dado>
          <Dado rotulo="Valor no Omie (importado, só referência)">{c.valor_mensal ? brl(c.valor_mensal) : ''}</Dado>
          <Dado rotulo="Dia de faturamento">{c.dia_faturamento ?? ''}</Dado>
          <Dado rotulo="Renovação" className="sm:col-span-2">{[p?.indice, p?.tipo_pagamento, p?.modelo_renovacao].filter(Boolean).join(' · ')}</Dado>
          <Dado rotulo="Tipo de faturamento">{c.tipo_faturamento}</Dado>
          <Dado rotulo="Periodicidade">{c.periodicidade_meses ? `${c.periodicidade_meses} mês(es)` : ''}</Dado>
          <Dado rotulo="Vendedor" opcional>{c.vendedor}</Dado>
          <Dado rotulo="Implantação" opcional>{c.implantacao_valor == null ? '' : c.implantacao_valor > 0 ? `${brl(c.implantacao_valor)}${c.implantacao_faturar_em ? ` · faturada em ${dateBR(c.implantacao_faturar_em)}` : ''}` : 'Sem implantação (R$ 0,00)'}</Dado>
          <Dado rotulo="Início da mensalidade" opcional>{c.cobranca_inicio ? dateBR(c.cobranca_inicio) : ''}</Dado>
          <Dado rotulo="Fidelidade">{c.fidelidade_meses == null ? (c.vigencia_inicial && c.vigencia_inicial <= semFidelidadeApos() ? 'Sem fidelidade (mais de 12 meses de contrato)' : '') : c.fidelidade_meses === 0 ? 'Sem fidelidade' : `${c.fidelidade_meses} meses${c.fidelidade_fim ? ` · até ${dateBR(c.fidelidade_fim)}` : ''}`}</Dado>
          <MultaDado numero={c.numero} />
          <Dado rotulo="Observações" className="sm:col-span-3" opcional>{c.observacoes}</Dado>
        </div>
        {podeEditar && <Button size="sm" onClick={() => setEditando(true)}><Pencil className="size-3.5" aria-hidden />Editar dados</Button>}
      </div>
      <Recolhivel titulo="Histórico do status" resumo={f.historico_status.length ? `${f.historico_status.length} troca(s)` : 'nenhuma troca registrada'}>
        {!f.historico_status.length ? <p className="text-ink-400">Nenhuma troca de status registrada. O status vem da importação do Omie; a troca manual também fica registrada.</p> : (
          <ul className="space-y-0.5">{f.historico_status.map((h, i) => <li key={i} className="flex flex-wrap items-center gap-2"><span className="tabular text-ink-500">{new Date(h.em).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</span><span>{h.de ?? '—'} → <b>{h.para}</b></span><Badge tone={h.origem === 'importacao' ? 'brand' : 'neutral'}>{h.origem === 'importacao' ? 'importação do Omie' : 'manual'}</Badge>{h.por_nome && <span className="text-ink-500">{h.por_nome}</span>}</li>)}</ul>
        )}
      </Recolhivel>
      {podeExcluir && <div className="flex justify-end"><Button size="sm" variant="ghost" className="text-danger-700" onClick={() => setExcluindo(true)}><Trash2 className="size-3.5" aria-hidden />Excluir contrato</Button></div>}
      {editando && <EditarDados f={f} onClose={() => setEditando(false)} />}
      {excluindo && <ExcluirContrato f={f} onClose={() => setExcluindo(false)} onExcluido={onExcluido} />}
    </div>
  )
}

/** Troca do status do contrato (o status também vem da importação do Omie). */
/** Contrato com vigência inicial até esta data já passou dos 12 meses: não tem mais fidelidade. */
const semFidelidadeApos = () => { const d = new Date(); d.setFullYear(d.getFullYear() - 1); return d.toISOString().slice(0, 10) }

/** Multa por rescisão imotivada hoje: 30% das mensalidades que faltam no período de fidelidade (cláusula 4.5.1). */
function MultaDado({ numero }: { numero: string }) {
  const m = useMultaFidelidade(numero).data
  return (
    <Dado rotulo="Multa se rescindir sem motivo hoje">
      {m ? (m.multa > 0 ? `${brl(m.multa)} · ${Math.round(m.percentual * 100)}% × ${m.mensalidades_faltantes} mensalidade(s) até ${dateBR(m.periodo_fim)}` : `Sem multa (período até ${dateBR(m.periodo_fim)})`) : ''}
    </Dado>
  )
}

function StatusSelect({ numero, situacao }: { numero: string; situacao: SituacaoContrato }) {
  const qc = useQueryClient(); const toast = useToast()
  const troca = useMutation({
    mutationFn: (novo: SituacaoContrato) => atualizarContrato(numero, { situacao: novo }),
    onSuccess: async () => { await invalidarContrato(qc); toast('Status alterado') },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível alterar o status', 'error'),
  })
  return (
    <Select value={situacao} disabled={troca.isPending} aria-label="Status do contrato" className="h-8 w-36 text-[12.5px]"
      onChange={(e) => { const novo = e.target.value as SituacaoContrato; if (novo !== situacao) void confirmar(`Mudar o status do contrato ${numero} de ${situacao} para ${novo}? A próxima importação do Omie pode trocar de novo.`).then((ok) => { if (ok) troca.mutate(novo) }) }}>
      <option>Ativo</option><option>Suspenso</option><option>Cancelado</option>
    </Select>
  )
}

/** Exclusão do contrato em duas etapas: resumo do que será apagado e, depois, a digitação do número do contrato. */
function ExcluirContrato({ f, onClose, onExcluido }: { f: FichaContrato; onClose: () => void; onExcluido: () => void }) {
  const qc = useQueryClient(); const toast = useToast()
  const b = useBloqueiosExclusao(f.contrato.numero)
  const [etapa, setEtapa] = useState<1 | 2>(1)
  const [digitado, setDigitado] = useState('')
  const exclui = useMutation({
    mutationFn: () => excluirContrato(f.contrato.numero, digitado.trim()),
    onSuccess: async (r) => { await invalidarContrato(qc); toast(`Contrato ${r.numero} excluído (${r.itens_apagados} item(ns) do cadastro apagado(s)). Um retrato dele ficou guardado.`); onClose(); onExcluido() },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível excluir', 'error'),
  })
  const d = b.data
  const bloqueios = d ? [d.titulos > 0 && `${d.titulos} título(s) emitido(s)`, d.linhas > 0 && 'faturamento já calculado', d.concessoes > 0 && `${d.concessoes} concessão(ões) de desconto/isenção`, d.anual && 'contrato anual'].filter(Boolean) as string[] : []
  return (
    <Modal open onClose={onClose} size="md" title={`Excluir contrato ${f.contrato.numero}`}
      footer={etapa === 1
        ? <><Button onClick={onClose}>Cancelar</Button><Button variant="primary" disabled={!d || bloqueios.length > 0} onClick={() => setEtapa(2)}>Continuar</Button></>
        : <><Button onClick={() => setEtapa(1)}>Voltar</Button><Button variant="primary" className="bg-danger-600 hover:bg-danger-700" loading={exclui.isPending} disabled={digitado.trim() !== f.contrato.numero} onClick={() => exclui.mutate()}>Excluir definitivamente</Button></>}>
      <div className="space-y-3 text-[13px]">
        {etapa === 1 ? (
          <>
            <p><b>Etapa 1 de 2.</b> Você vai excluir o contrato <b>{f.contrato.numero}</b> de <b>{f.cliente?.nome_fantasia ?? f.cliente?.razao_social}</b>.</p>
            {!d ? <p className="text-ink-500">Conferindo o que será apagado…</p> : (
              <>
                {bloqueios.length > 0 && <p className="rounded-lg border border-danger-200 bg-danger-50 p-2.5 text-danger-700"><b>Não pode ser excluído:</b> {bloqueios.join(', ')}. Para tirar o contrato de uso, mude o status para Cancelado.</p>}
                <ul className="list-inside list-disc text-ink-700"><li>{d.servicos} serviço(s) do modelo do contrato</li><li>{d.itens} item(ns) de cadastro nas unidades</li><li>{d.unidades} vínculo(s) de unidade</li><li>{d.ciclos} ciclo(s) de renovação e o perfil de renovação</li></ul>
                <p className="text-ink-600">Um retrato completo do contrato fica guardado. Contratos que ainda existem no Omie voltam na próxima importação.</p>
              </>
            )}
          </>
        ) : (
          <>
            <p><b>Etapa 2 de 2.</b> Para confirmar, digite o número do contrato:</p>
            <p className="tabular rounded-lg bg-brand-25 px-3 py-2 text-center text-[15px] font-semibold">{f.contrato.numero}</p>
            <Input value={digitado} onChange={(e) => setDigitado(e.target.value)} placeholder="Digite o número do contrato" aria-label="Digite o número do contrato para confirmar" autoFocus />
          </>
        )}
      </div>
    </Modal>
  )
}

function EditarDados({ f, onClose }: { f: FichaContrato; onClose: () => void }) {
  const qc = useQueryClient(); const toast = useToast()
  const c = f.contrato; const p = f.renovacao.perfil
  const [v, setV] = useState({ situacao: c.situacao, ini: c.vigencia_inicial ?? '', fim: c.vigencia_final ?? '', dia: c.dia_faturamento ? String(c.dia_faturamento) : '', vendedor: c.vendedor ?? '', obs: c.observacoes ?? '', projeto: c.projeto_omie ?? '', indice: p?.indice ?? '', modelo: p?.modelo_renovacao ?? '', pagamento: p?.tipo_pagamento ?? '', fid: c.fidelidade_meses == null ? '' : String(c.fidelidade_meses), fidIni: c.fidelidade_inicio ?? '', implV: c.implantacao_valor == null ? '' : String(c.implantacao_valor), implData: c.implantacao_faturar_em ?? '', cobIni: c.cobranca_inicio ?? '' })
  const set = (x: Partial<typeof v>) => setV((a) => ({ ...a, ...x }))
  const salva = useMutation({
    mutationFn: () => atualizarContrato(c.numero, { situacao: v.situacao, vigencia_inicial: v.ini || null, vigencia_final: v.fim || null, dia_faturamento: dec(v.dia), vendedor: v.vendedor, observacoes: v.obs, projeto_omie: v.projeto || null, indice: v.indice || null, modelo_renovacao: v.modelo || null, tipo_pagamento: v.pagamento || null, fidelidade_meses: v.fid === '' ? null : Number(v.fid), fidelidade_inicio: v.fidIni || null, implantacao_valor: v.implV === '' ? null : dec(v.implV), implantacao_faturar_em: v.implData || null, cobranca_inicio: v.cobIni || null }),
    onSuccess: async () => { await invalidarContrato(qc); toast('Contrato atualizado'); onClose() },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  return (
    <Modal open onClose={onClose} size="lg" title={`Editar contrato ${c.numero}`} footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" loading={salva.isPending} onClick={() => salva.mutate()}>Salvar</Button></>}>
      <div className="grid gap-3 sm:grid-cols-3 text-[13px]">
        <Field label="Status"><Select value={v.situacao} onChange={(e) => set({ situacao: e.target.value as SituacaoContrato })}><option>Ativo</option><option>Suspenso</option><option>Cancelado</option></Select></Field>
        <Field label="Vigência inicial"><Input type="date" value={v.ini} onChange={(e) => set({ ini: e.target.value })} /></Field>
        <Field label="Vigência final"><Input type="date" value={v.fim} onChange={(e) => set({ fim: e.target.value })} /></Field>
        <Field label="Dia de faturamento"><Input inputMode="numeric" value={v.dia} onChange={(e) => set({ dia: e.target.value })} /></Field>
        <Field label="Projeto no Omie"><Select value={v.projeto} onChange={(e) => set({ projeto: e.target.value })}><option value="">—</option>{TIPOS_PROJETO.map((t) => <option key={t}>{t}</option>)}</Select></Field>
        <Field label="Índice de reajuste"><Select value={v.indice} onChange={(e) => set({ indice: e.target.value })}><option value="">—</option>{['IGP-M', 'IPCA', 'INPC', 'IPC', 'Sem índice'].map((i) => <option key={i}>{i}</option>)}</Select></Field>
        <Field label="Tipo de renovação"><Select value={v.modelo} onChange={(e) => set({ modelo: e.target.value })}><option value="">—</option><option>Automática</option><option>Aditivo</option></Select></Field>
        <Field label="Pagamento"><Select value={v.pagamento} onChange={(e) => set({ pagamento: e.target.value })}><option value="">—</option><option>Pré-Pago</option><option>Pós-Pago</option></Select></Field>
        <Field label="Valor da implantação (R$)" hint="0 = sem implantação"><Input inputMode="decimal" value={v.implV} onChange={(e) => set({ implV: e.target.value })} /></Field>
        <Field label="Data de faturamento da implantação"><Input type="date" value={v.implData} onChange={(e) => set({ implData: e.target.value })} /></Field>
        <Field label="Início da cobrança recorrente"><Input type="date" value={v.cobIni} onChange={(e) => set({ cobIni: e.target.value })} /></Field>
        <Field label="Fidelidade (meses)" hint="0 = sem fidelidade"><Input inputMode="numeric" value={v.fid} onChange={(e) => set({ fid: e.target.value.replace(/\D/g, '') })} /></Field>
        <Field label="Início da fidelidade"><Input type="date" value={v.fidIni} onChange={(e) => set({ fidIni: e.target.value })} /></Field>
        <Field label="Vendedor"><Input value={v.vendedor} onChange={(e) => set({ vendedor: e.target.value })} /></Field>
        <Field label="Observações" className="sm:col-span-3"><Input value={v.obs} onChange={(e) => set({ obs: e.target.value })} /></Field>
      </div>
    </Modal>
  )
}

function Servicos({ f, podeEditar }: { f: FichaContrato; podeEditar: boolean }) {
  const qc = useQueryClient(); const toast = useToast()
  const [novo, setNovo] = useState<ServicoForm | null>(null)
  const [cancelando, setCancelando] = useState<AlvoCancelamento | null>(null)
  const [fiscal, setFiscal] = useState<{ codigo: string; produto: string | null } | null>(null)
  // edição de um serviço que já existe: o código fica fixo; o que muda depende de onde o preço mora (modelo do contrato, itens das unidades ou kits)
  const [editando, setEditando] = useState<ServicoFicha | null>(null)
  const fecha = () => { setNovo(null); setEditando(null) }
  const refaz = async () => { await invalidarContrato(qc) }
  const grava = useMutation({
    mutationFn: async (s: ServicoForm) => {
      const p = payloadServico(s)
      if (editando && editando.origem === 'cadastro' && s.modo !== 'POR KIT') {
        // serviço que já tem itens nas unidades: atualiza o preço em todos eles (o mesmo que a correção em massa do cálculo) e recalcula o último mês
        const campos = Object.fromEntries(['modo', 'valor_fixo', 'placa_fixo', 'fx1_qtd', 'fx1_valor', 'fx2_qtd', 'fx2_valor', 'fx3_qtd', 'fx3_valor', 'fx4_qtd', 'fx4_valor', 'fx5_qtd', 'fx5_valor', 'faixa_modo', 'faixa1_por_placa', 'faixa_por_unidade'].map((k) => [k, p[k] ?? null]))
        await atualizarServicoContrato(f.contrato.numero, editando.codigo_produto, campos, null, ['ATIVO', 'SUSPENSO'])
        if (f.faturamento.competencia) await recalcular(f.faturamento.competencia)
      } else await salvarServicoContrato(f.contrato.numero, p)
      // conferido e salvo: some da lista de validar
      if (editando?.codigo_produto) await resolverValidar(f.contrato.numero, editando.codigo_produto)
    },
    onSuccess: async () => { await refaz(); toast(editando ? 'Serviço atualizado' : 'Serviço salvo no contrato'); fecha() },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  const remove = useMutation({ mutationFn: (cod: string) => removerServicoContrato(f.contrato.numero, cod), onSuccess: async () => { await refaz(); toast('Serviço retirado do contrato') }, onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível retirar', 'error') })
  const aplica = useMutation({ mutationFn: async () => { const r = await aplicarServicosContrato(f.contrato.numero); if (r.itens_criados && f.faturamento.competencia) await recalcular(f.faturamento.competencia); return r }, onSuccess: async (r) => { await refaz(); toast(r.itens_criados ? `${int(r.itens_criados)} item(ns) criado(s) nas unidades vinculadas e faturamento recalculado.` : 'Nada a aplicar: as unidades vinculadas já têm os itens.') }, onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível aplicar', 'error') })
  const temModelo = f.servicos.some((s) => s.origem === 'modelo')
  // itens lançados por importação que ainda precisam de conferência (serviço e cliente)
  const validar = useValidarContrato(f.contrato.numero)
  const porCodigo = new Map((validar.data ?? []).filter((i) => i.codigo_produto).map((i) => [i.codigo_produto as string, i.motivo] as const))
  const doCliente = (validar.data ?? []).find((i) => !i.codigo_produto)
  const baixa = useMutation({ mutationFn: (cod: string | null) => resolverValidar(f.contrato.numero, cod), onSuccess: async () => { await qc.invalidateQueries({ queryKey: ['contratos'] }); toast('Marcado como validado') }, onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível validar', 'error') })
  return (
    <div className="space-y-3">
      {doCliente && <div className="flex flex-wrap items-center gap-2 rounded-lg border border-orange-200 bg-orange-50 px-3 py-2 text-[12.5px] text-orange-900"><Badge tone="warn">Validar cliente</Badge><span className="min-w-0 flex-1">{doCliente.motivo}</span>{podeEditar && <Button size="sm" loading={baixa.isPending} onClick={() => baixa.mutate(null)}>Marcar como validado</Button>}</div>}
      <div className="flex flex-wrap items-center gap-2">
        {podeEditar && <Button size="sm" onClick={() => setNovo(servicoVazio())}><Plus className="size-3.5" aria-hidden />Adicionar serviço</Button>}
        {podeEditar && temModelo && f.unidades.length > 0 && <Button size="sm" variant="primary" loading={aplica.isPending} onClick={() => aplica.mutate()} title="Cria os itens do cadastro nas unidades já vinculadas ao contrato">Aplicar aos itens das unidades</Button>}
        <Link to={rotaCalculo({ contrato: f.contrato.numero })} className="ml-auto inline-flex items-center gap-0.5 text-[12px] font-medium text-brand-700 hover:underline">Abrir no cálculo de faturamento<ArrowUpRight className="size-3" aria-hidden /></Link>
      </div>
      {!f.servicos.length ? <p className="text-ink-500">Nenhum serviço cadastrado.</p> : (
        <table className="w-full text-[12.5px]">
          <thead><tr className="text-left text-[11px] uppercase tracking-wide text-ink-500"><th className="py-1 pr-2">Serviço</th><th className="pr-2">Modo</th><th className="pr-2">Valor de cobrança</th><th className="pr-2 text-right">Unidades</th><th className="pr-2 text-right">Calculado</th><th /></tr></thead>
          <tbody>{f.servicos.map((s) => (
            <tr key={`${s.origem}-${s.codigo_produto}`} className="border-t border-ink-100 align-top">
              <td className="py-1.5 pr-2">{s.codigo_produto ?? '—'}<span className="block text-[11px] text-ink-500">{s.produto}</span>{s.codigo_produto && porCodigo.has(s.codigo_produto) && <span className="mt-1 block max-w-md text-[11.5px] text-orange-800"><Badge tone="warn" className="mr-1">Validar</Badge>{porCodigo.get(s.codigo_produto)}</span>}</td>
              <td className="pr-2">{s.modo ?? '—'}</td>
              <td className="tabular pr-2">{precoTexto(s)}</td>
              <td className="tabular pr-2 text-right">{s.origem === 'modelo' ? <Badge tone="warn" title="Ainda sem itens nas unidades">sem unidades</Badge> : int(s.unidades)}</td>
              <td className="tabular pr-2 text-right">{s.valor_calculado == null ? '—' : brl(s.valor_calculado)}</td>
              <td className="whitespace-nowrap text-right">{podeEditar && <Button size="sm" onClick={() => { setEditando(s); setNovo(formDoServico(s)) }} aria-label={`Editar o serviço ${s.codigo_produto ?? ''}`}><Pencil className="size-3.5" aria-hidden />Editar</Button>}{podeEditar && s.codigo_produto && porCodigo.has(s.codigo_produto) && <Button size="sm" variant="ghost" loading={baixa.isPending} onClick={() => baixa.mutate(s.codigo_produto)} title="Conferido sem mudar nada: tira o aviso de validar">Validado</Button>}{podeEditar && s.codigo_produto && <Button size="sm" variant="ghost" onClick={() => setFiscal({ codigo: s.codigo_produto as string, produto: s.produto })} title="Tributação, códigos de serviço e alíquotas deste serviço no Omie (exceção ao padrão)" aria-label={`Dados fiscais do serviço ${s.codigo_produto}`}>Dados fiscais</Button>}{podeEditar && s.codigo_produto && <Button size="sm" variant="ghost" onClick={() => setCancelando({ codigo: s.codigo_produto as string, produto: s.produto, origem: s.origem, unidades: s.unidades, itens: s.itens })} title="Para de cobrar o serviço (com data e motivo) e guarda o histórico; dá para reativar" aria-label={`Cancelar o serviço ${s.codigo_produto}`}>Cancelar</Button>}{podeEditar && s.origem === 'modelo' && <Button size="sm" variant="ghost" loading={remove.isPending} onClick={() => { void confirmar(`Retirar o serviço ${s.codigo_produto ?? ''} do contrato?`).then((ok) => { if (ok) { remove.mutate(s.codigo_produto ?? ''); } })}} aria-label={`Retirar o serviço ${s.codigo_produto ?? ''}`}><Trash2 className="size-3.5" aria-hidden />Retirar</Button>}</td>
            </tr>))}</tbody>
        </table>
      )}
      <ServicosCancelados contrato={f.contrato.numero} podeEditar={podeEditar} />
      <p className="text-[12px] text-ink-500">Serviços com itens nas unidades se editam no cálculo de faturamento; os que ainda estão sem unidades podem ser retirados aqui (erro de cadastro) e viram itens quando as unidades forem vinculadas. Para parar de cobrar um serviço use <b>Cancelar</b>: guarda a data, o motivo e o histórico.</p>
      {fiscal && <ExcecaoOmieModal contrato={f.contrato.numero} codigo={fiscal.codigo} produto={fiscal.produto} onClose={() => setFiscal(null)} />}
      {cancelando && <CancelarServicoModal contrato={f.contrato.numero} alvo={cancelando} onClose={() => setCancelando(null)} />}
      {novo && (
        <Modal open onClose={fecha} size="lg" title={editando ? `Editar o serviço ${editando.codigo_produto ?? ''} do contrato ${f.contrato.numero}` : `Adicionar serviço ao contrato ${f.contrato.numero}`} footer={<><Button onClick={fecha}>Cancelar</Button><Button variant="primary" loading={grava.isPending} disabled={!!erroServico(novo)} onClick={() => grava.mutate(novo)}>Salvar serviço</Button></>}>
          {editando && editando.origem === 'cadastro' && editando.modo !== 'POR KIT' && <p className="mb-2 rounded-lg border border-ink-100 bg-brand-25 p-2.5 text-[12.5px] text-ink-700">Este serviço já tem itens nas unidades: a mudança vale para <b>todas as unidades</b> do contrato neste serviço e o faturamento do último mês é recalculado.</p>}
          <ServicoContratoForm s={novo} onChange={setNovo} codigoFixo={!!editando} />
          {erroServico(novo) && <p className="mt-2 text-[12.5px] text-ink-600">{erroServico(novo)}</p>}
        </Modal>
      )}
    </div>
  )
}

function Unidades({ f, podeEditar }: { f: FichaContrato; podeEditar: boolean }) {
  const qc = useQueryClient(); const toast = useToast()
  const [unidadeDesv, setUnidadeDesv] = useState<{ cod_empresa: number; cod_unidade: number; nome: string } | null>(null)
  const [unidadeServ, setUnidadeServ] = useState<{ cod_empresa: number; cod_unidade: number; nome: string } | null>(null)
  const [vinculando, setVinculando] = useState(false)
  const itensQ = useFatItens()
  const desvincula = useMutation({
    mutationFn: async (cod: number) => { const r = await desvincularEmpresaDoContrato(cod, f.contrato.numero); if (f.faturamento.competencia) await recalcular(f.faturamento.competencia); return r },
    onSuccess: async (r) => { await invalidarContrato(qc); toast(`Empresa desvinculada do contrato ${f.contrato.numero}: ${r.unidades} unidade(s) soltas, ${r.itens} item(ns) sem contrato.${f.faturamento.competencia ? ' Faturamento recalculado.' : ''}`) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível desvincular', 'error'),
  })
  const porEmpresa = useMemo(() => { const m = new Map<number, FichaContrato['unidades']>(); for (const u of f.unidades) m.set(u.cod_empresa, [...(m.get(u.cod_empresa) ?? []), u]); return [...m.entries()] }, [f.unidades])
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-ink-600">
        <span>Unidades e empresas do Opslog deste contrato. Dá para vincular, escolher os serviços de cada unidade e desvincular aqui mesmo.</span>
        {podeEditar && <Button size="sm" variant="primary" className="ml-auto" onClick={() => setVinculando(true)}><Plus className="size-3.5" aria-hidden />Vincular unidades</Button>}
      </div>
      {f.empresas_omie.length > 0 && <div className="rounded-xl border border-ink-100 p-3"><div className="text-[11px] font-semibold uppercase tracking-wide text-ink-500">Código do Omie × empresa</div><ul className="mt-1 space-y-0.5">{f.empresas_omie.map((o) => <li key={`${o.cod_empresa}|${o.codigo_omie}`}>Empresa <b>#{o.cod_empresa}</b> ↔ contrato <b>{o.codigo_omie}</b>{o.cnpj ? ` · CNPJ ${cnpjFmt(o.cnpj)}` : ''}{o.observacao ? ` · ${o.observacao}` : ''}{podeEditar && <Button size="sm" variant="ghost" className="ml-2" loading={desvincula.isPending && desvincula.variables === o.cod_empresa} onClick={() => { void confirmar(`Desvincular a empresa #${o.cod_empresa} do contrato ${f.contrato.numero}? Remove o código do Omie, solta as unidades do contrato e tira o contrato dos itens da empresa (nada é apagado).`).then((ok) => { if (ok) { desvincula.mutate(o.cod_empresa); } })}}>Desvincular</Button>}</li>)}</ul></div>}
      {!porEmpresa.length ? <p className="text-ink-500">Nenhuma unidade vinculada ainda.</p> : porEmpresa.map(([cod, us]) => (
        <div key={cod} className="rounded-xl border border-ink-100">
          <div className="flex items-center gap-2 border-b border-ink-100 bg-brand-25 px-3 py-1.5 font-medium"><span>Empresa #{cod} · {us[0]?.empresa ?? '—'}</span>{podeEditar && <Button size="sm" variant="ghost" className="ml-auto" loading={desvincula.isPending && desvincula.variables === cod} onClick={() => { void confirmar(`Desvincular a empresa ${us[0]?.empresa ?? ''} (#${cod}) do contrato ${f.contrato.numero}? Remove o código do Omie, solta as unidades do contrato e tira o contrato dos itens da empresa (nada é apagado; as unidades ficam sem contrato até serem vinculadas a outro).`).then((ok) => { if (ok) { desvincula.mutate(cod); } })}} aria-label={`Desvincular a empresa ${cod} do contrato`}>Desvincular</Button>}</div>
          <table className="w-full text-[12.5px]"><thead><tr className="text-left text-[11px] uppercase tracking-wide text-ink-500"><th className="px-3 py-1">Unidade</th><th className="pr-2 text-right">Cód.</th><th className="pr-2 text-right">Placas</th><th className="pr-2 text-right">Serviços</th>{podeEditar && <th />}</tr></thead>
            <tbody>{us.map((u) => <tr key={u.cod_unidade} className="border-t border-ink-100"><td className="px-3 py-1">{u.unidade ?? '—'}</td><td className="tabular pr-2 text-right text-ink-500">{u.cod_unidade}</td><td className="tabular pr-2 text-right">{u.placas == null ? '—' : int(u.placas)}</td><td className="tabular pr-2 text-right">{int(u.servicos)}</td>{podeEditar && <td className="whitespace-nowrap pr-2 text-right"><Button size="sm" className="mr-1.5" disabled={!itensQ.data} motivo="Carregando os itens do cadastro…" onClick={() => setUnidadeServ({ cod_empresa: cod, cod_unidade: u.cod_unidade, nome: u.unidade ?? String(u.cod_unidade) })} title="Escolher quais serviços do contrato esta unidade tem">Serviços…</Button><Button size="sm" onClick={() => setUnidadeDesv({ cod_empresa: cod, cod_unidade: u.cod_unidade, nome: u.unidade ?? String(u.cod_unidade) })} title="Tirar esta unidade do contrato, ou movê-la para outro">Desvincular…</Button></td>}</tr>)}</tbody></table>
        </div>))}
      {vinculando && <VincularUnidadesContrato contrato={f.contrato.numero} competencia={f.faturamento.competencia ?? null} onClose={() => setVinculando(false)} />}
      {unidadeServ && itensQ.data && <ServicosDaUnidade contrato={f.contrato.numero} competencia={f.faturamento.competencia ?? `${new Date().toISOString().slice(0, 7)}-01`} unidade={unidadeServ}
        servicos={f.servicos.map((s) => ({ codigo_produto: s.codigo_produto, produto: s.produto, modo: s.modo, origem: s.origem, itens_ativos: s.origem === 'cadastro' ? s.unidades : 0, itens_suspensos: 0 }))}
        itens={itensQ.data} onClose={() => { setUnidadeServ(null); void invalidarContrato(qc) }} />}
      {unidadeDesv && <DesvincularUnidade contrato={f.contrato.numero} unidade={unidadeDesv} competencia={f.faturamento.competencia ?? null} onClose={() => setUnidadeDesv(null)} />}
    </div>
  )
}

function Renovacao({ f, podeEditar }: { f: FichaContrato; podeEditar: boolean }) {
  const p = f.renovacao.perfil
  const { can } = useAuth(); const qc = useQueryClient(); const toast = useToast()
  const [editando, setEditando] = useState(false)
  const [desconto, setDesconto] = useState(false)
  const { open: abrirCiclo } = useRenovacaoDrawer()
  const anuais = useAnuaisContratos()
  const anualDoContrato = anuais.data?.find((a) => a.contrato === f.contrato.numero) ?? null
  const [editandoAnual, setEditandoAnual] = useState(false)
  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-3"><div className="grid flex-1 gap-4 sm:grid-cols-3"><Dado rotulo="Índice de reajuste">{p?.indice}</Dado><Dado rotulo="Tipo de renovação">{p?.modelo_renovacao}</Dado><Dado rotulo="Pagamento">{p?.tipo_pagamento}</Dado></div>{podeEditar && <Button size="sm" onClick={() => setEditando(true)}><Pencil className="size-3.5" aria-hidden />Editar</Button>}</div>
      {editando && <EditarDados f={f} onClose={() => setEditando(false)} />}
      {desconto && <ConcessaoForm open onClose={() => setDesconto(false)} inicial={{ contrato: f.contrato.numero }} onCriada={() => { setDesconto(false); void invalidarConcessao(qc); void invalidarContrato(qc); toast('Pedido de desconto ou isenção registrado') }} />}
      <div>
        <div className="mb-1 flex items-center justify-between"><div className="text-[11px] font-semibold uppercase tracking-wide text-ink-500">Ciclos de renovação</div><Link to="/renovacoes" className="inline-flex items-center gap-0.5 text-[12px] font-medium text-brand-700 hover:underline">Renovações<ArrowUpRight className="size-3" aria-hidden /></Link></div>
        {!f.renovacao.ciclos.length ? <p className="text-ink-500">Sem ciclo de renovação registrado.</p> : (
          <table className="w-full text-[12.5px]"><thead><tr className="text-left text-[11px] uppercase tracking-wide text-ink-500"><th className="py-1">Mês</th><th>Vigência renovada</th><th className="text-right">Valor antigo</th><th className="text-right">Valor novo</th><th>Índice</th><th>Nova vigência</th>{podeEditar && <th />}</tr></thead>
            <tbody>{f.renovacao.ciclos.map((c) => <tr key={c.competencia} className="border-t border-ink-100"><td className="py-1">{competenciaLabel(c.competencia)}</td><td>{dateBR(c.vigencia_final_original)}</td><td className="tabular text-right">{brl(c.valor_antigo)}</td><td className="tabular text-right">{c.valor_novo_aplicado != null ? brl(c.valor_novo_aplicado) : c.valor_novo_manual != null ? brl(c.valor_novo_manual) : '—'}</td><td>{c.indice ?? '—'}{c.taxa_aplicada != null ? ` ${(c.taxa_aplicada * 100).toFixed(2)}%` : ''}</td><td>{c.nova_vigencia ? dateBR(c.nova_vigencia) : '—'}</td>{podeEditar && <td className="text-right"><Button size="sm" onClick={() => abrirCiclo(f.contrato.numero, c.competencia)} title="Valor novo, índice, nova vigência e etapas deste ciclo de renovação">Abrir ciclo</Button></td>}</tr>)}</tbody></table>
        )}
      </div>
      <div>
        <div className="mb-1 flex items-center justify-between"><div className="text-[11px] font-semibold uppercase tracking-wide text-ink-500">Descontos e isenções</div><span className="flex items-center gap-2">{can('concessoes') && <Button size="sm" onClick={() => setDesconto(true)}><Plus className="size-3.5" aria-hidden />Novo desconto ou isenção</Button>}<Link to={rotaDescontos(f.contrato.numero)} className="inline-flex items-center gap-0.5 text-[12px] font-medium text-brand-700 hover:underline">Ver todos<ArrowUpRight className="size-3" aria-hidden /></Link></span></div>
        {!f.concessoes.length ? <p className="text-ink-500">Nenhuma concessão para este contrato.</p> : (
          <table className="w-full text-[12.5px]"><thead><tr className="text-left text-[11px] uppercase tracking-wide text-ink-500"><th className="py-1">Desconto</th><th>Início</th><th>Parcelas</th><th>Situação</th><th>Módulos</th></tr></thead>
            <tbody>{f.concessoes.map((c) => <tr key={c.id} className="border-t border-ink-100"><td className="py-1">{(c.pct * 100).toFixed(1)}%{c.tipo ? ` · bloco ${c.tipo}` : ''}</td><td>{competenciaLabel(c.mes_inicio)}</td><td>{c.qtd_parcelas}</td><td>{c.situacao.replace(/_/g, ' ')}</td><td>{c.modulos ?? '—'}</td></tr>)}</tbody></table>
        )}
      </div>
      {f.anual && <div className="rounded-xl border border-ink-100 p-3"><div className="flex items-center justify-between gap-2"><div className="text-[11px] font-semibold uppercase tracking-wide text-ink-500">Contrato anual</div>{podeEditar && anualDoContrato && <Button size="sm" onClick={() => setEditandoAnual(true)}><Pencil className="size-3.5" aria-hidden />Editar contrato anual</Button>}</div><p className="mt-1">Anuidade {f.anual.valor_total != null ? brl(f.anual.valor_total) : '—'} · fatura nos meses {f.anual.meses_faturamento?.join(', ') ?? '—'} · <Link to={rotaAnuais(f.contrato.numero)} className="font-medium text-brand-700 hover:underline">Ver nos contratos anuais</Link></p></div>}
      {editandoAnual && anualDoContrato && <ContratoAnualEditor contrato={anualDoContrato} onClose={() => setEditandoAnual(false)} />}
    </div>
  )
}

function Faturamento({ f, podeEditar }: { f: FichaContrato; podeEditar: boolean }) {
  const qc = useQueryClient(); const toast = useToast()
  const comp = f.faturamento.competencia ?? null
  const calc = useFatContratoServicos(comp ?? '', comp ? f.contrato.numero : null)
  const andamento = useFatAndamento(comp ?? '')
  const revisado = !!andamento.data?.find((a) => a.contrato === f.contrato.numero)?.conferido
  const revisa = useMutation({
    mutationFn: async () => {
      try { await resolverContrato(comp as string, f.contrato.numero, false, null) }
      catch (e) {
        // contrato com desconto em vigor: pede a confirmação de que o desconto foi revisado
        if (e instanceof Error && /desconto em vigor/i.test(e.message) && await confirmar(`O contrato ${f.contrato.numero} tem desconto em vigor. Confirma que o desconto foi revisado?`)) await resolverContrato(comp as string, f.contrato.numero, true, null)
        else throw e
      }
    },
    onSuccess: async () => { await invalidarContrato(qc); await invalidarFaturamento(qc); toast(`Contrato ${f.contrato.numero} marcado como revisado`) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível marcar como revisado', 'error'),
  })
  const recalcula = useMutation({
    mutationFn: () => recalcular(f.faturamento.competencia as string),
    onSuccess: async () => { await invalidarContrato(qc); await invalidarFaturamento(qc); toast('Faturamento do mês recalculado') },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível recalcular', 'error'),
  })
  const dif = f.faturamento.calculado != null && f.contrato.valor_mensal ? f.faturamento.calculado - f.contrato.valor_mensal : null
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <Dado rotulo={`Calculado no ProFin${f.faturamento.competencia ? ` (${competenciaLabel(f.faturamento.competencia)})` : ''}`}>{f.faturamento.calculado != null ? brl(f.faturamento.calculado) : ''}</Dado>
        <Dado rotulo="Valor no Omie (importado, só referência)">{f.contrato.valor_mensal ? brl(f.contrato.valor_mensal) : ''}</Dado>
        <Dado rotulo="Diferença">{dif == null ? '' : <span className={cn(Math.abs(dif) > 1 && 'font-medium text-orange-700')}>{dif > 0 ? '+' : ''}{brl(dif)}</span>}</Dado>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {podeEditar && f.faturamento.competencia && <Button size="sm" loading={recalcula.isPending} onClick={() => recalcula.mutate()} title="Recalcula o faturamento do mês com o cadastro atual deste contrato">Recalcular o mês</Button>}
        {podeEditar && comp && (revisado ? <Badge tone="ok">revisado em {competenciaLabel(comp)}</Badge> : <Button size="sm" variant="primary" loading={revisa.isPending} onClick={() => revisa.mutate()} title="Marca este contrato como revisado (conferido) neste mês, igual ao cartão do Resolver o mês">Marcar como revisado</Button>)}
        <Link to={rotaCalculo({ contrato: f.contrato.numero })} className="inline-flex items-center gap-0.5 text-[12px] font-medium text-brand-700 hover:underline">Abrir no cálculo de faturamento<ArrowUpRight className="size-3" aria-hidden /></Link>
      </div>
      {comp && (
        <div>
          <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-ink-500">Cálculo de {competenciaLabel(comp)} por serviço</div>
          {calc.isLoading ? <Spinner /> : !(calc.data ?? []).length ? <p className="text-ink-500">Sem cálculo para este contrato neste mês. Use “Recalcular o mês”.</p> : (
            <table className="w-full text-[12.5px]"><thead><tr className="text-left text-[11px] uppercase tracking-wide text-ink-500"><th className="py-1">Serviço</th><th>Modo</th><th className="text-right">Unid.</th><th className="text-right">Placas</th><th>Faixa</th><th className="text-right">Valor</th></tr></thead>
              <tbody>{(calc.data ?? []).map((s) => (
                <tr key={`${s.origem}-${s.codigo_produto}`} className="border-t border-ink-100 align-top">
                  <td className="py-1">{s.codigo_produto ?? '—'}<span className="block text-[11px] text-ink-500">{s.produto}</span>{s.memoria && <span className="mt-0.5 block max-w-md text-[11.5px] text-ink-500">{s.memoria}</span>}</td>
                  <td>{s.modo ?? '—'}</td><td className="tabular text-right">{int(s.unidades)}</td><td className="tabular text-right">{int(s.placas)}</td><td>{s.faixa ?? '—'}</td>
                  <td className="tabular text-right font-semibold">{s.valor == null ? '—' : brl(s.valor)}</td>
                </tr>))}</tbody></table>
          )}
          <p className="mt-1 text-[12px] text-ink-500">Para mudar preço, faixa ou unidades de um serviço, use as abas Serviços e Unidades desta ficha.</p>
        </div>
      )}
      <div>
        <div className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-ink-500">Últimos títulos emitidos</div>
        {!f.faturamento.titulos.length ? <p className="text-ink-500">Nenhum título emitido para este contrato.</p> : (
          <table className="w-full text-[12.5px]"><thead><tr className="text-left text-[11px] uppercase tracking-wide text-ink-500"><th className="py-1">Emissão</th><th>NF</th><th className="text-right">Valor</th><th>Vencimento</th><th>Situação</th></tr></thead>
            <tbody>{f.faturamento.titulos.map((t, i) => <tr key={i} className="border-t border-ink-100"><td className="py-1">{t.emissao ? dateBR(t.emissao) : '—'}</td><td>{t.nota_fiscal ?? '—'}</td><td className="tabular text-right">{brl(t.valor)}</td><td>{dateBR(t.vencimento)}</td><td>{t.situacao}</td></tr>)}</tbody></table>
        )}
      </div>
    </div>
  )
}

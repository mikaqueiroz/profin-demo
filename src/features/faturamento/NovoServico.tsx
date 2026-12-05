import { useEffect, useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Plus, Trash2 } from 'lucide-react'
import { criarItens, useFatContratoProjeto, useFatContratosOmie, useFatUnidadesContrato, useFatUnidadesNovas, type FaixaModo, type FatItem, recalcular } from '@/data/faturamentoCalc'
import { Badge, Button, Field, Input, Modal, Select } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { int } from '@/lib/format'
import { TIPOS_PROJETO } from '@/data/faturamentoCalc'
import { PrecoPorModo } from './PrecoPorModo'
import { CampoServico, useCatalogoServicos } from './CampoServico'
import { invalidarFaturamento } from '@/data/invalidar'

const MODOS = ['PLACA-FAIXA', 'PLACA-FIXO', 'VALOR FIXO', 'POR KIT', 'COLABORADOR', 'SEM COBRANÇA']
const PROJETOS: readonly string[] = TIPOS_PROJETO
const STATUS = ['ATIVO', 'INATIVO']   // o serviço é só ativo ou inativo

export interface Preenchimento { cod_empresa?: number | null; empresa?: string | null; cod_unidade?: number | null; unidade?: string | null; contrato?: string | null; projeto_omie?: string | null }

type Servico = Record<string, string> & { soma_grupo: string }
const vazio = (): Servico => ({ codigo_produto: '', produto: '', modo: 'PLACA-FAIXA', valor_fixo: '', placa_fixo: '', kit_valor: '', kit_qtd: '1', soma_grupo: '', faixa_modo: '', faixa1_por_placa: '',
  fx1_qtd: '', fx1_valor: '', fx2_qtd: '', fx2_valor: '', fx3_qtd: '', fx3_valor: '', fx4_qtd: '', fx4_valor: '', fx5_qtd: '', fx5_valor: '' })
const num = (s: string | undefined) => { const t = (s ?? '').trim().replace(',', '.'); if (t === '') return null; const n = Number(t); return Number.isFinite(n) ? n : null }
const manual = (_modo: string, projeto: string) => /^valida/i.test(projeto)

/** Cadastro de cliente, unidade e serviços contratados (com o preço). Substitui o lançamento manual na aba BASE da planilha. */
export function NovoServico({ open, onClose, competencia, itens, inicial }: { open: boolean; onClose: () => void; competencia: string; itens: FatItem[]; inicial?: Preenchimento | null }) {
  const qc = useQueryClient()
  const toast = useToast()
  const novas = useFatUnidadesNovas(competencia)
  const unidadesContrato = useFatUnidadesContrato(competencia, open)
  const contratosOmie = useFatContratosOmie(open).data ?? []
  const [cli, setCli] = useState({ cod_empresa: '', empresa: '', cod_unidade: '', unidade: '' })
  const [ctr, setCtr] = useState({ contrato: '', projeto_omie: 'Variavel', status: 'ATIVO', inicio_cobranca: '', observacao: '' })
  const [servs, setServs] = useState<Servico[]>([vazio()])
  const [confirmou, setConfirmou] = useState(false)
  const clienteDoContrato = contratosOmie.find((k) => k.numero === ctr.contrato.trim())
  const projetos = useFatContratoProjeto().data
  const projetoDoContrato = (projetos ?? []).find((p) => p.contrato === ctr.contrato.trim())?.projeto_omie ?? null   // o tipo é do contrato

  useEffect(() => {
    if (!open) return
    setCli({ cod_empresa: inicial?.cod_empresa != null ? String(inicial.cod_empresa) : '', empresa: inicial?.empresa ?? '', cod_unidade: inicial?.cod_unidade != null ? String(inicial.cod_unidade) : '', unidade: inicial?.unidade ?? '' })
    setCtr({ contrato: inicial?.contrato ?? '', projeto_omie: inicial?.projeto_omie ?? 'Variavel', status: 'ATIVO', inicio_cobranca: '', observacao: '' })
    setServs([vazio()]); setConfirmou(false)
  }, [open, inicial])

  // O que o cadastro já sabe: catálogo de serviços (SRV → nome) e empresas conhecidas
  const catalogoLista = useCatalogoServicos()
  const catalogo = useMemo(() => { const m = new Map<string, string>(); for (const i of itens) if (i.codigo_produto && i.produto && !m.has(i.codigo_produto)) m.set(i.codigo_produto, i.produto); return [...m.entries()].sort() }, [itens])
  const empresas = useMemo(() => { const m = new Map<number, string>(); for (const i of itens) if (i.cod_empresa != null && i.empresa && !m.has(i.cod_empresa)) m.set(i.cod_empresa, i.empresa); return [...m.entries()].sort((a, b) => a[1].localeCompare(b[1])) }, [itens])
  const codEmp = Number(cli.cod_empresa) || null
  const codUni = Number(cli.cod_unidade) || null
  const daEmpresa = useMemo(() => (codEmp == null ? [] : itens.filter((i) => i.cod_empresa === codEmp && i.status === 'ATIVO')), [itens, codEmp])
  const daUnidade = useMemo(() => daEmpresa.filter((i) => i.cod_unidade === codUni), [daEmpresa, codUni])
  const empresaConhecida = codEmp != null && itens.some((i) => i.cod_empresa === codEmp)
  const nomeEmpresa = empresaConhecida ? itens.find((i) => i.cod_empresa === codEmp)?.empresa : null
  const nomeUnidade = codEmp != null && codUni != null ? itens.find((i) => i.cod_empresa === codEmp && i.cod_unidade === codUni)?.unidade : null

  const preencher = (v: string) => {
    if (v.startsWith('n:')) { const [e, u] = v.slice(2).split('|').map(Number); const x = (novas.data ?? []).find((n) => n.cod_empresa === e && n.cod_unidade === u); if (x) { setCli({ cod_empresa: String(x.cod_empresa), empresa: x.empresa ?? '', cod_unidade: String(x.cod_unidade), unidade: x.unidade ?? '' }); const v = (unidadesContrato.data ?? []).find((y) => y.cod_empresa === e && y.cod_unidade === u); const c = v?.contratos[0] ?? v?.sugestao; if (c) setCtr((z) => ({ ...z, contrato: z.contrato || c })) } }
    if (v.startsWith('e:')) { const e = Number(v.slice(2)); const nome = empresas.find(([c]) => c === e)?.[1] ?? ''; const ref = itens.find((i) => i.cod_empresa === e && i.contrato); setCli({ cod_empresa: String(e), empresa: nome, cod_unidade: '', unidade: '' }); if (ref) setCtr((c) => ({ ...c, contrato: c.contrato || ref.contrato || '', projeto_omie: ref.projeto_omie ?? c.projeto_omie })) }
  }
  const setServ = (k: number, campo: string, v: string) => setServs((x) => x.map((s, i) => (i === k ? { ...s, [campo]: v } : s)))

  // empresa que já contrata outro módulo: confirmar com o Atendimento qual módulo a unidade nova usa
  const exigeConfirmacao = (empresaConhecida && !!codUni && !nomeUnidade) || (novas.data ?? []).some((n) => n.cod_empresa === codEmp && n.cod_unidade === codUni && n.empresa_conhecida)

  const salvar = useMutation({
    mutationFn: async () => {
      if (codEmp == null || codUni == null) throw new Error('Informe o código da empresa e o da unidade (os mesmos do Opslog).')
      const lista = servs.map((s) => {
        const faixas = Object.fromEntries([1, 2, 3, 4, 5].flatMap((n) => [[`fx${n}_qtd`, num(s[`fx${n}_qtd`])], [`fx${n}_valor`, num(s[`fx${n}_valor`])]]))
        return {
          cod_empresa: codEmp, empresa: cli.empresa.trim(), cod_unidade: codUni, unidade: cli.unidade.trim(),
          contrato: ctr.contrato.trim() || null, projeto_omie: (projetoDoContrato ?? ctr.projeto_omie) || null, status: ctr.status, inicio_cobranca: ctr.inicio_cobranca || null, observacao: ctr.observacao.trim() || null,
          codigo_produto: s.codigo_produto.trim().toUpperCase() || null, produto: s.produto.trim() || null, modo: s.modo, faixa_por_unidade: !!s.soma_grupo, faixa1_por_placa: !!s.faixa1_por_placa,
          valor_fixo: num(s.valor_fixo), placa_fixo: num(s.placa_fixo), kit_valor: num(s.kit_valor), kit_qtd: s.modo === 'POR KIT' ? num(s.kit_qtd) : null, faixa_modo: (s.faixa_modo === 'ADICIONAL' ? 'ADICIONAL' : 'SUBSTITUI') as FaixaModo, ...faixas,
        }
      })
      const r = await criarItens(lista)
      await recalcular(competencia)   // se o uso do mês ainda não foi importado, só cadastra
      return r
    },
    onSuccess: async (r) => { await invalidarFaturamento(qc); toast(`${r.criados} serviço(s) cadastrado(s) e faturamento recalculado`); onClose() },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível cadastrar', 'error'),
  })

  const pode = !!codEmp && !!codUni && !!(cli.empresa.trim() || nomeEmpresa) && !!(cli.unidade.trim() || nomeUnidade) && servs.every((s) => s.codigo_produto.trim() || s.modo === 'SEM COBRANÇA') && (!exigeConfirmacao || confirmou)
  const inp = (k: string, label: string, valor: string, set: (v: string) => void, extra?: { tipo?: string; placeholder?: string; list?: string }) =>
    <Field label={label}><Input type={extra?.tipo ?? 'text'} value={valor} placeholder={extra?.placeholder} list={extra?.list} onChange={(e) => set(e.target.value)} data-campo={k} /></Field>

  return (
    <Modal open={open} onClose={onClose} title="Cadastrar cliente / serviço contratado" size="lg"
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" loading={salvar.isPending} disabled={!pode} onClick={() => salvar.mutate()}>Cadastrar e recalcular</Button></>}>
      <div className="space-y-5 text-[13px]">
        <p className="text-ink-600">Registre aqui o que o cliente contratou e por qual valor. O item fica protegido contra a reimportação da planilha e toda mudança futura de preço ou status fica no histórico.</p>

        <section className="space-y-3">
          <h3 className="text-[12px] font-semibold uppercase tracking-wide text-ink-500">1. Cliente e unidade</h3>
          <Field label="Preencher a partir de">
            <Select value="" onChange={(e) => preencher(e.target.value)} aria-label="Preencher a partir de">
              <option value="">Digitar manualmente…</option>
              {!!(novas.data ?? []).length && <optgroup label={`Unidades novas do Opslog (${int((novas.data ?? []).length)})`}>
                {(novas.data ?? []).map((n) => <option key={`${n.cod_empresa}|${n.cod_unidade}`} value={`n:${n.cod_empresa}|${n.cod_unidade}`}>{n.empresa} · {n.unidade} · {n.placas ?? 0} placas · {n.usada_para ?? '?'}</option>)}
              </optgroup>}
              <optgroup label="Empresa já cadastrada (nova unidade ou novo serviço)">{empresas.map(([c, n]) => <option key={c} value={`e:${c}`}>{n} (#{c})</option>)}</optgroup>
            </Select>
          </Field>
          <div className="grid gap-3 sm:grid-cols-4">
            {inp('cod_empresa', 'Cód. empresa', cli.cod_empresa, (v) => setCli((x) => ({ ...x, cod_empresa: v.replace(/\D/g, '') })))}
            <div className="sm:col-span-3">{inp('empresa', 'Empresa', nomeEmpresa ?? cli.empresa, (v) => setCli((x) => ({ ...x, empresa: v })), { placeholder: nomeEmpresa ? 'já cadastrada' : 'nome da empresa' })}</div>
            {inp('cod_unidade', 'Cód. unidade', cli.cod_unidade, (v) => setCli((x) => ({ ...x, cod_unidade: v.replace(/\D/g, '') })))}
            <div className="sm:col-span-3">{inp('unidade', 'Unidade', nomeUnidade ?? cli.unidade, (v) => setCli((x) => ({ ...x, unidade: v })), { placeholder: nomeUnidade ? 'já cadastrada' : 'nome da unidade' })}</div>
          </div>
          {empresaConhecida && (
            <div className="rounded-lg border border-brand-100 bg-brand-25 p-3 text-[12.5px] text-ink-700">
              <b>{nomeEmpresa}</b> já está no cadastro com {int(daEmpresa.length)} item(ns) ativo(s)
              {daEmpresa.length > 0 && <>: {[...new Set(daEmpresa.map((i) => i.codigo_produto).filter(Boolean))].join(', ')}</>}.
              {daUnidade.length > 0 && <div className="mt-1 text-orange-800">A unidade {nomeUnidade} já tem ativo: {daUnidade.map((i) => `${i.codigo_produto} (${i.modo})`).join(', ')}. Cadastrar o mesmo serviço de novo é bloqueado; corrija o item existente.</div>}
            </div>
          )}
        </section>

        <section className="space-y-3">
          <h3 className="text-[12px] font-semibold uppercase tracking-wide text-ink-500">2. Contrato</h3>
          <div className="grid gap-3 sm:grid-cols-4">
            <Field label="Contrato (Omie)" hint={clienteDoContrato ? `${clienteDoContrato.cliente ?? ''} · ${clienteDoContrato.situacao}` : ctr.contrato.trim() ? 'Não está nos contratos importados do Omie' : 'Escolha na lista'}>
              <Input list="ns-contratos" value={ctr.contrato} placeholder="2026/00123" onChange={(e) => setCtr((x) => ({ ...x, contrato: e.target.value.split(' — ')[0] }))} data-campo="contrato" />
              <datalist id="ns-contratos">{contratosOmie.map((k) => <option key={k.numero} value={`${k.numero} — ${k.cliente ?? ''}`}>{k.situacao}</option>)}</datalist>
            </Field>
            <Field label="Tipo no Omie (projeto)" hint={projetoDoContrato ? 'É do contrato.' : 'O primeiro serviço define o tipo do contrato.'}><Select value={projetoDoContrato ?? ctr.projeto_omie} disabled={!!projetoDoContrato} onChange={(e) => setCtr((x) => ({ ...x, projeto_omie: e.target.value }))}>{PROJETOS.map((p) => <option key={p}>{p}</option>)}</Select></Field>
            <Field label="Status"><Select value={ctr.status} onChange={(e) => setCtr((x) => ({ ...x, status: e.target.value }))}>{STATUS.map((p) => <option key={p}>{p}</option>)}</Select></Field>
            {inp('inicio', 'Início da cobrança', ctr.inicio_cobranca, (v) => setCtr((x) => ({ ...x, inicio_cobranca: v })), { tipo: 'date' })}
          </div>
        </section>

        <section className="space-y-3">
          <h3 className="text-[12px] font-semibold uppercase tracking-wide text-ink-500">3. Serviços contratados e preço</h3>
          <datalist id="srv-catalogo">{catalogo.map(([c, n]) => <option key={c} value={c}>{n}</option>)}</datalist>
          {servs.map((s, k) => (
            <div key={k} className="space-y-3 rounded-xl border border-ink-100 p-3">
              <div className="grid gap-3 sm:grid-cols-4">
                <CampoServico codigo={s.codigo_produto} nome={s.produto} catalogo={catalogoLista} onChange={(c, n) => setServs((x) => x.map((y, i) => (i === k ? { ...y, codigo_produto: c, produto: n } : y)))} />
                <Field label="Modo de cobrança"><Select value={s.modo} onChange={(e) => setServ(k, 'modo', e.target.value)}>{MODOS.map((m) => <option key={m}>{m}</option>)}</Select></Field>
              </div>
              {manual(s.modo, ctr.projeto_omie) && <p className="text-[12px] text-ink-500">Linha manual: o valor é informado a cada ciclo na conferência (Validação, Projeto 30- e Colaborador).</p>}
              <PrecoPorModo modo={s.modo} valor={(c) => s[c] ?? ''} onChange={(c, v) => setServ(k, c, v)} faixaModo={s.faixa_modo === 'ADICIONAL' ? 'ADICIONAL' : 'SUBSTITUI'} onFaixaModo={(v) => setServ(k, 'faixa_modo', v)} faixa1PorPlaca={!!s.faixa1_por_placa} onFaixa1PorPlaca={(v) => setServ(k, 'faixa1_por_placa', v ? '1' : '')} />
              {s.modo === 'PLACA-FAIXA' && (
                <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5 size-4 accent-brand-600" checked={!!s.soma_grupo} onChange={(e) => setServ(k, 'soma_grupo', e.target.checked ? '1' : '')} />
                  <span><b>Regra:</b> as placas das unidades do mesmo contrato e serviço são somadas e a faixa vale para o total. <b>Exceção:</b> marque para esta unidade pagar a própria faixa (não somar).</span></label>
              )}
              {servs.length > 1 && <div className="text-right"><Button size="sm" variant="ghost" onClick={() => setServs((x) => x.filter((_, i) => i !== k))}><Trash2 className="size-3.5" aria-hidden />Remover serviço</Button></div>}
            </div>
          ))}
          <Button size="sm" onClick={() => setServs((x) => [...x, vazio()])}><Plus className="size-3.5" aria-hidden />Adicionar outro serviço à unidade</Button>
        </section>

        <section className="space-y-3">
          <Field label="Observação (opcional)"><Input value={ctr.observacao} onChange={(e) => setCtr((x) => ({ ...x, observacao: e.target.value }))} placeholder="Ex.: aditivo, condição comercial, quem pediu a ativação" /></Field>
          {exigeConfirmacao && (
            <label className="flex items-start gap-2 rounded-lg bg-orange-50 p-3 text-orange-900"><input type="checkbox" className="mt-0.5 size-4 accent-brand-600" checked={confirmou} onChange={(e) => setConfirmou(e.target.checked)} />
              <span>Alinhei com o Atendimento qual módulo esta unidade usa e que o cliente quer usar o serviço nela. Só cobramos unidade com placas depois dessa confirmação.</span></label>
          )}
          {ctr.status !== 'ATIVO' && <Badge tone="neutral">Com o status {ctr.status} o item não é cobrado até virar ATIVO.</Badge>}
        </section>
      </div>
    </Modal>
  )
}

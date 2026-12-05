import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Circle, Plus } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { cadastrarContrato, type SituacaoContrato } from '@/data/contratosCad'
import { getEmpresa } from '@/data/empresas'
import { getClient } from '@/data/client'
import { documentoValido, numeroContratoPadrao, soDigitos } from '@/lib/documento'
import { TIPOS_PROJETO } from '@/data/faturamentoCalc'
import { salvarOmieContrato } from '@/data/omiePadroes'
import { Button, Card, Empty, Field, Input, PageHeader, Select } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { erroServico, payloadServico, ServicoContratoForm, servicoVazio, type ServicoForm } from '@/features/contratos/ServicoContratoForm'
import { rotaContrato } from '@/lib/rotas'
import { brl, dateBR } from '@/lib/format'
import { invalidarContrato } from '@/data/invalidar'

const INDICES = ['IGP-M', 'IPCA', 'INPC', 'IPC', 'Sem índice']
/** Periodicidade do faturamento: o texto vai para o tipo de faturamento do contrato e o número de meses para a periodicidade (contrato não mensal entra em Contratos anuais). */
const PERIODICIDADES: Array<{ meses: number; rotulo: string; tipo: string }> = [
  { meses: 1, rotulo: 'Todo mês (mensal)', tipo: 'Todo Mês (mensal)' }, { meses: 3, rotulo: 'Trimestral', tipo: 'Trimestral' },
  { meses: 6, rotulo: 'Semestral', tipo: 'Semestral' }, { meses: 12, rotulo: 'Anual', tipo: 'Anual' },
]
const dec = (s: string) => { const t = s.trim().replace(',', '.'); if (t === '') return null; const n = Number(t); return Number.isFinite(n) ? n : null }

function Secao({ id, titulo, subtitulo, children }: { id?: string; titulo: string; subtitulo?: string; children: React.ReactNode }) {
  return (
    <div id={id} className="scroll-mt-16">
      <Card className="p-5">
        <h2 className="text-[14px] font-semibold">{titulo}</h2>
        {subtitulo && <p className="mt-0.5 text-[12.5px] text-ink-500">{subtitulo}</p>}
        <div className="mt-4">{children}</div>
      </Card>
    </div>
  )
}

/** Cadastro do contrato sem unidades: só o que vem do contrato. Unidades e empresa do Opslog entram depois, pela conciliação do consolidado. */
export default function ContratoNovo() {
  const { can } = useAuth()
  const nav = useNavigate()
  const qc = useQueryClient()
  const toast = useToast()
  const [f, setF] = useState({ numero: '', nome: '', cnpj: '', situacao: 'Ativo' as SituacaoContrato, ini: '', fim: '', projeto: '', dia: '', venc: '', vendedor: '', obs: '', indice: '', modelo: '', pagamento: '', fid: '', fidIni: '', implV: '', implData: '', cobIni: '', descPct: '', descIni: '', descFim: '', per: '1', valorPeriodo: '' })
  const [servicos, setServicos] = useState<ServicoForm[]>([servicoVazio()])
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, ...p }))
  const digitos = soDigitos(f.cnpj)
  const docOk = (digitos.length === 11 || digitos.length === 14) && documentoValido(digitos)
  const cliente = useQuery({ queryKey: ['contrato-novo', 'cliente', digitos], queryFn: () => getEmpresa(digitos), enabled: docOk, staleTime: 30_000 })
  const numeroTxt = f.numero.trim()
  const numeroJa = useQuery({
    queryKey: ['contrato-novo', 'numero', numeroTxt],
    queryFn: async () => (await (await getClient()).select<{ numero: string }>('contratos', { columns: 'numero', eq: { numero: numeroTxt } })).length > 0,
    enabled: numeroTxt.length >= 4, staleTime: 10_000,
  })
  const periodo = PERIODICIDADES.find((p) => String(p.meses) === f.per) ?? PERIODICIDADES[0]

  const erro = (() => {
    if (!f.numero.trim()) return 'Informe o código do Omie (nº do contrato).'
    if (!f.nome.trim()) return 'Informe o nome do cliente.'
    if (digitos.length !== 11 && digitos.length !== 14) return 'Informe o CNPJ (14 dígitos) ou CPF (11 dígitos) do cliente.'
    if (!docOk) return `O ${digitos.length === 11 ? 'CPF' : 'CNPJ'} informado não é válido: confira os dígitos.`
    if (numeroJa.data) return `O contrato ${numeroTxt} já está cadastrado.`
    if (!f.ini || !f.fim) return 'Informe a vigência inicial e a final.'
    if (f.fim < f.ini) return 'A vigência final não pode ser antes da inicial.'
    if (!f.projeto) return 'Escolha o projeto no Omie.'
    if (periodo.meses > 1 && !((dec(f.valorPeriodo) ?? 0) > 0)) return `Informe o valor do faturamento ${periodo.rotulo.toLowerCase()} (R$ por período).`
    if (!f.indice) return 'Escolha o índice de reajuste aplicado.'
    if (!f.modelo) return 'Escolha o tipo de renovação.'
    if (f.implV.trim() === '' || !((dec(f.implV) ?? -1) >= 0)) return 'Informe o valor da implantação (0 se não houver).'
    if ((dec(f.implV) ?? 0) > 0 && !f.implData) return 'Informe a data em que a implantação será faturada.'
    if (!f.cobIni) return 'Informe quando começa a cobrança recorrente (mensalidade).'
    if (!(Number(f.venc) >= 1 && Number(f.venc) <= 31) || !Number.isInteger(Number(f.venc))) return 'Informe o dia de vencimento da cobrança (1 a 31).'
    if (f.fid === '' || !(Number(f.fid) >= 0 && Number(f.fid) <= 120)) return 'Informe a fidelidade do cliente (0 = sem fidelidade).'
    if (f.descPct && !((dec(f.descPct) ?? 0) > 0 && (dec(f.descPct) ?? 0) <= 100)) return 'O desconto deve estar entre 0 e 100%.'
    if (!servicos.length) return 'Inclua ao menos um serviço.'
    for (const s of servicos) { const e = erroServico(s, true); if (e) return e }
    return null
  })()

  const cadastra = useMutation({
    mutationFn: async () => { const r = await cadastrarContrato({
      numero: f.numero.trim(), nome: f.nome.trim(), cnpj: digitos, situacao: f.situacao, vigencia_inicial: f.ini, vigencia_final: f.fim, projeto_omie: f.projeto,
      tipo_faturamento: periodo.tipo, periodicidade_meses: periodo.meses, valor_mensal: periodo.meses > 1 ? dec(f.valorPeriodo) : null,
      dia_faturamento: dec(f.dia), vendedor: f.vendedor.trim() || null, observacoes: f.obs.trim() || null,
      indice: f.indice, modelo_renovacao: f.modelo, tipo_pagamento: f.pagamento || null, fidelidade_meses: Number(f.fid), fidelidade_inicio: f.fidIni || null,
      implantacao_valor: dec(f.implV) ?? 0, implantacao_faturar_em: (dec(f.implV) ?? 0) > 0 ? f.implData : null, cobranca_inicio: f.cobIni,
      desconto_pct: f.descPct ? (dec(f.descPct) as number) / 100 : null, desconto_inicio: f.descIni || null, desconto_fim: f.descFim || null,
      servicos: servicos.map(payloadServico),
    })
      // o vencimento vai com os dados do Omie do contrato (tipo “dia fixo do mês” e o dia)
      await salvarOmieContrato(r.numero, { tipo_vencimento: 'Fixar dia do mês (1 a 31)', dias_vencimento: String(Number(f.venc)) })
      return r
    },
    onSuccess: async (r) => { await invalidarContrato(qc); toast(`Contrato ${r.numero} cadastrado com ${r.servicos} serviço(s). Vincule as unidades pela conciliação do consolidado.`); nav(rotaContrato(r.numero)) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível cadastrar', 'error'),
  })

  const dadosOk = !!(f.numero.trim() && f.nome.trim() && docOk && !numeroJa.data && f.ini && f.fim && f.fim >= f.ini && f.projeto && (periodo.meses === 1 || (dec(f.valorPeriodo) ?? 0) > 0) && Number(f.venc) >= 1 && Number(f.venc) <= 31)
  const etapas = [
    { id: 'sec-contrato', rotulo: 'Contrato', ok: dadosOk },
    { id: 'sec-renovacao', rotulo: 'Renovação', ok: !!(f.indice && f.modelo) },
    { id: 'sec-cobranca', rotulo: 'Implantação e cobrança', ok: !!(f.cobIni && f.implV.trim() !== '' && (dec(f.implV) ?? 0) >= 0 && ((dec(f.implV) ?? 0) === 0 || f.implData)) },
    { id: 'sec-fidelidade', rotulo: 'Fidelidade', ok: f.fid !== '' },
    { id: 'sec-servicos', rotulo: 'Serviços', ok: servicos.length > 0 && servicos.every((x) => !erroServico(x, true)) },
  ]
  const ir = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  // valor conhecido de antemão: serviços de valor fixo e kits (os por placa dependem do uso das unidades)
  const fixos = servicos.reduce((t, x) => t + (x.modo === 'VALOR FIXO' ? dec(x.v.valor_fixo ?? '') ?? 0 : x.modo === 'POR KIT' ? x.kits.reduce((k, l) => k + (l.isento ? 0 : (dec(l.valor) ?? 0) * (dec(l.qtd) ?? 0)), 0) : 0), 0)
  const porPlaca = servicos.filter((x) => x.modo === 'PLACA-FIXO' || x.modo === 'PLACA-FAIXA').length

  if (!can('importar')) return <div><PageHeader title="Cadastrar novo contrato" /><Empty title="Sem permissão">Só os perfis de administrador e analista cadastram contratos.</Empty></div>
  return (
    <div className="mx-auto max-w-4xl space-y-4 pb-10">
      <PageHeader title="Cadastrar novo contrato" subtitle="Só o que vem do contrato. As unidades e a empresa do Opslog entram depois, na conciliação do consolidado." />

      <nav aria-label="Etapas do cadastro" className="sticky top-0 z-10 flex flex-wrap gap-2 rounded-xl border border-ink-100 bg-white/95 px-3 py-2 shadow-sm backdrop-blur">
        {etapas.map((e, i) => (
          <button key={e.id} type="button" onClick={() => ir(e.id)} className={'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[12.5px] font-medium ' + (e.ok ? 'border-cyan-200 bg-cyan-50 text-cyan-800' : 'border-ink-200 bg-white text-ink-600 hover:bg-ink-50')}>
            {e.ok ? <Check className="size-3.5" aria-hidden /> : <Circle className="size-3.5" aria-hidden />}{i + 1}. {e.rotulo}
          </button>
        ))}
      </nav>

      <Secao id="sec-contrato" titulo="Contrato no Omie">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Código do Omie (nº do contrato)" hint={numeroJa.data ? <span className="text-red-700">Este contrato já está cadastrado.</span> : numeroTxt && !numeroContratoPadrao(numeroTxt) ? <span className="text-amber-700">Fora do padrão ano/número (2026/00123): confira.</span> : 'Formato ano/número, ex.: 2026/00123'}><Input value={f.numero} onChange={(e) => set({ numero: e.target.value })} placeholder="2026/00123" /></Field>
          <Field label="Nome do cliente" className="sm:col-span-2"><Input value={f.nome} onChange={(e) => set({ nome: e.target.value })} /></Field>
          <Field label="CNPJ ou CPF" hint={digitos.length >= 11 && !docOk ? <span className="text-red-700">Documento inválido: confira os dígitos.</span> : cliente.data ? <span className="text-cyan-800">Cliente já cadastrado: {cliente.data.nome_fantasia || cliente.data.razao_social}. {!f.nome.trim() && <button type="button" className="font-medium text-brand-700 hover:underline" onClick={() => set({ nome: cliente.data?.razao_social ?? cliente.data?.nome_fantasia ?? '' })}>Usar o nome</button>}</span> : 'É por ele que o contrato se liga ao cliente.'}><Input inputMode="numeric" value={f.cnpj} onChange={(e) => set({ cnpj: e.target.value })} placeholder="00.000.000/0000-00" /></Field>
          <Field label="Status"><Select value={f.situacao} onChange={(e) => set({ situacao: e.target.value as SituacaoContrato })}><option>Ativo</option><option>Suspenso</option><option>Cancelado</option></Select></Field>
          <Field label="Projeto no Omie"><Select value={f.projeto} onChange={(e) => set({ projeto: e.target.value })}><option value="">Escolha…</option>{TIPOS_PROJETO.map((t) => <option key={t}>{t}</option>)}</Select></Field>
          <Field label="Vigência inicial"><Input type="date" value={f.ini} onChange={(e) => set({ ini: e.target.value })} /></Field>
          <Field label="Vigência final"><Input type="date" value={f.fim} onChange={(e) => set({ fim: e.target.value })} /></Field>
          <Field label="Periodicidade do faturamento" hint={periodo.meses > 1 ? 'Contrato não mensal: entra em Contratos anuais, com os meses de faturamento a partir da vigência inicial.' : undefined}><Select value={f.per} onChange={(e) => set({ per: e.target.value })}>{PERIODICIDADES.map((p) => <option key={p.meses} value={p.meses}>{p.rotulo}</option>)}</Select></Field>
          {periodo.meses > 1 && <Field label={`Valor do faturamento ${periodo.rotulo.toLowerCase()} (R$) *`} hint="Valor cobrado a cada período (anuidade)."><Input inputMode="decimal" value={f.valorPeriodo} onChange={(e) => set({ valorPeriodo: e.target.value })} placeholder="12000" /></Field>}
          <Field label="Dia de faturamento"><Input inputMode="numeric" value={f.dia} onChange={(e) => set({ dia: e.target.value })} placeholder="1" /></Field>
          <Field label="Dia de vencimento da cobrança *" hint="Dia do mês (1 a 31) em que a fatura vence"><Input inputMode="numeric" value={f.venc} onChange={(e) => set({ venc: e.target.value })} placeholder="10" /></Field>
          <Field label="Vendedor"><Input value={f.vendedor} onChange={(e) => set({ vendedor: e.target.value })} /></Field>
          <Field label="Observações" className="sm:col-span-2"><Input value={f.obs} onChange={(e) => set({ obs: e.target.value })} /></Field>
        </div>
      </Secao>

      <Secao id="sec-renovacao" titulo="Renovação">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Índice de reajuste aplicado"><Select value={f.indice} onChange={(e) => set({ indice: e.target.value })}><option value="">Escolha…</option>{INDICES.map((i) => <option key={i}>{i}</option>)}</Select></Field>
          <Field label="Tipo de renovação"><Select value={f.modelo} onChange={(e) => set({ modelo: e.target.value })}><option value="">Escolha…</option><option>Automática</option><option>Aditivo</option></Select></Field>
          <Field label="Pagamento" hint="Opcional."><Select value={f.pagamento} onChange={(e) => set({ pagamento: e.target.value })}><option value="">—</option><option>Pré-Pago</option><option>Pós-Pago</option></Select></Field>
        </div>
      </Secao>

      <Secao id="sec-cobranca" titulo="Implantação e início da cobrança" subtitulo="Entram no cálculo do faturamento: a implantação é cobrada uma vez, no mês da data informada; a mensalidade só cobra a partir do início da cobrança recorrente.">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Valor da implantação (R$)" hint="Informe 0 se não houver implantação."><Input inputMode="decimal" value={f.implV} onChange={(e) => set({ implV: e.target.value })} placeholder="0" /></Field>
          {(dec(f.implV) ?? 0) > 0 && <Field label="Data de faturamento da implantação"><Input type="date" value={f.implData} onChange={(e) => set({ implData: e.target.value })} /></Field>}
          <Field label="Início da cobrança recorrente (mensalidade)" hint={<button type="button" className="font-medium text-brand-700 hover:underline" onClick={() => set({ cobIni: f.ini })}>Usar a vigência inicial</button>}><Input type="date" value={f.cobIni} onChange={(e) => set({ cobIni: e.target.value })} /></Field>
        </div>
      </Secao>

      <Secao id="sec-fidelidade" titulo="Fidelidade do cliente" subtitulo="Prazo de permanência combinado em contrato. Use 0 quando o cliente não tem fidelidade.">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Fidelidade"><Select value={['', '0', '12', '24', '36', '48', '60'].includes(f.fid) ? f.fid : 'outro'} onChange={(e) => set({ fid: e.target.value === 'outro' ? '18' : e.target.value })}><option value="">Escolha…</option><option value="0">Sem fidelidade</option><option value="12">12 meses</option><option value="24">24 meses</option><option value="36">36 meses</option><option value="48">48 meses</option><option value="60">60 meses</option><option value="outro">Outro prazo…</option></Select></Field>
          {!['', '0', '12', '24', '36', '48', '60'].includes(f.fid) && <Field label="Meses de fidelidade"><Input inputMode="numeric" value={f.fid} onChange={(e) => set({ fid: e.target.value.replace(/\D/g, '') })} /></Field>}
          {f.fid !== '' && f.fid !== '0' && <Field label="Início da fidelidade" hint="Se vazio, vale a vigência inicial."><Input type="date" value={f.fidIni} onChange={(e) => set({ fidIni: e.target.value })} /></Field>}
        </div>
      </Secao>

      <Secao titulo="Descontos" subtitulo="Opcional. Vale para todos os serviços abaixo, no período informado.">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Desconto (%)"><Input inputMode="decimal" value={f.descPct} onChange={(e) => set({ descPct: e.target.value })} placeholder="10" /></Field>
          <Field label="Desde"><Input type="date" value={f.descIni} onChange={(e) => set({ descIni: e.target.value })} /></Field>
          <Field label="Até"><Input type="date" value={f.descFim} onChange={(e) => set({ descFim: e.target.value })} /></Field>
        </div>
      </Secao>

      <Secao id="sec-servicos" titulo="Serviços e valores da cobrança" subtitulo="O valor de cada serviço. Quando as unidades forem vinculadas, os itens de cada unidade nascem daqui.">
        <div className="space-y-3">
          {servicos.map((s, i) => <ServicoContratoForm key={i} s={s} exigirInicio titulo={`Serviço ${i + 1}`} onChange={(n) => setServicos((l) => l.map((x, k) => (k === i ? n : x)))} onRemover={servicos.length > 1 ? () => setServicos((l) => l.filter((_, k) => k !== i)) : undefined} />)}
          <Button onClick={() => setServicos((l) => [...l, servicoVazio()])}><Plus className="size-4" aria-hidden />Adicionar outro serviço</Button>
        </div>
      </Secao>

      <Secao titulo="Revisão" subtitulo="Confira antes de cadastrar. Depois do cadastro, vincule as unidades pela conciliação do consolidado e envie o contrato ao Omie.">
        <dl className="grid gap-x-6 gap-y-2 text-[13px] sm:grid-cols-2">
          <div><dt className="text-ink-500">Contrato e cliente</dt><dd className="font-medium">{f.numero.trim() || '—'} · {f.nome.trim() || '—'}</dd></div>
          <div><dt className="text-ink-500">Vigência</dt><dd className="font-medium">{f.ini && f.fim ? `${dateBR(f.ini)} a ${dateBR(f.fim)}` : '—'} · {periodo.rotulo}</dd></div>
          <div><dt className="text-ink-500">Início da cobrança · vencimento</dt><dd className="font-medium">{f.cobIni ? dateBR(f.cobIni) : '—'} · dia {f.venc || '—'}</dd></div>
          <div><dt className="text-ink-500">Fidelidade · renovação</dt><dd className="font-medium">{f.fid === '' ? '—' : f.fid === '0' ? 'sem fidelidade' : `${f.fid} meses`} · {f.indice || '—'} · {f.modelo || '—'}</dd></div>
          <div><dt className="text-ink-500">Implantação</dt><dd className="font-medium">{(dec(f.implV) ?? 0) > 0 ? `${brl(dec(f.implV))} em ${f.implData ? dateBR(f.implData) : '—'}` : 'sem implantação'}</dd></div>
          <div><dt className="text-ink-500">Desconto</dt><dd className="font-medium">{f.descPct ? `${f.descPct}% (embutido no preço no Omie)` : 'sem desconto'}</dd></div>
          <div className="sm:col-span-2"><dt className="text-ink-500">Serviços ({servicos.length})</dt>
            <dd className="font-medium">{periodo.meses > 1 ? `${brl(dec(f.valorPeriodo))} por período (${periodo.rotulo.toLowerCase()})` : `${brl(fixos)} em valores fixos e kits`}{porPlaca > 0 && periodo.meses === 1 ? ` + ${porPlaca} serviço(s) por placa, que dependem do uso das unidades` : ''}</dd></div>
        </dl>
      </Secao>

      <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-3 rounded-xl border border-ink-100 bg-white/95 px-4 py-3 shadow-sm backdrop-blur">
        <span className={erro ? 'mr-auto text-[12.5px] text-ink-600' : 'mr-auto text-[12.5px] text-cyan-800'}>{erro ?? 'Tudo certo para cadastrar.'}</span>
        <Button onClick={() => nav('/contratos')}>Cancelar</Button>
        <Button variant="primary" loading={cadastra.isPending} disabled={!!erro} onClick={() => cadastra.mutate()}>Cadastrar contrato</Button>
      </div>
    </div>
  )
}

import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getClient } from '@/data/client'
import { registrarImplantacaoDoMes, recalcular } from '@/data/faturamentoCalc'
import { Button, Field, Input, Modal } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { invalidarFaturamento } from '@/data/invalidar'
import { brl, competenciaLabel, dateBR } from '@/lib/format'

type Modo = 'so_implantacao' | 'todos' | 'alguns'
const dec = (s: string) => { const t = s.trim().replace(',', '.'); if (t === '') return null; const n = Number(t); return Number.isFinite(n) ? n : null }

/** Contrato novo: tem implantação a faturar no mês? Se sim, só ela ou também os serviços? Grava a resposta e ajusta o início da cobrança dos serviços. */
export function ImplantacaoDoMes({ contrato, competencia, servicos, onClose }: { contrato: string; competencia: string; servicos: Array<{ codigo: string; nome: string }>; onClose: () => void }) {
  const qc = useQueryClient(); const toast = useToast()
  const [tem, setTem] = useState<'' | 'sim' | 'nao'>('')
  const [valor, setValor] = useState('')
  const [modo, setModo] = useState<Modo | ''>('')
  const [sel, setSel] = useState<Set<string>>(new Set())
  const mes = competenciaLabel(competencia)
  // implantação já cadastrada no contrato (valor e data): vem preenchida
  const cad = useQuery({
    queryKey: ['fat', 'implantacao-cadastro', contrato],
    queryFn: async () => (await (await getClient()).select<{ implantacao_valor: number | null; implantacao_faturar_em: string | null }>('contratos', { columns: 'implantacao_valor,implantacao_faturar_em', eq: { numero: contrato } }))[0] ?? null,
    staleTime: 0,
  })
  const valorCad = cad.data?.implantacao_valor ?? null
  const dataCad = cad.data?.implantacao_faturar_em ?? null
  const temCad = (valorCad ?? 0) > 0
  const mesCad = dataCad ? dataCad.slice(0, 7) : null
  const noMes = temCad && mesCad === competencia.slice(0, 7)
  const [mexeu, setMexeu] = useState(false)
  useEffect(() => {
    if (mexeu || !temCad) return
    setValor(String(valorCad).replace('.', ','))
    if (noMes) setTem('sim')
  }, [mexeu, temCad, valorCad, noMes])
  const alterna = (c: string) => setSel((x) => { const n = new Set(x); if (n.has(c)) n.delete(c); else n.add(c); return n })
  const salva = useMutation({
    mutationFn: async () => {
      const r = await registrarImplantacaoDoMes({ contrato, competencia, tem: tem === 'sim', valor: dec(valor), modo: modo || null, servicos: [...sel] })
      await recalcular(competencia)
      return r
    },
    onSuccess: async (r) => {
      await invalidarFaturamento(qc)
      toast(r.implantacao ? `Implantação de ${brl(r.valor ?? 0)} registrada para ${mes}${r.servicos_que_comecam_no_mes_seguinte ? ` · ${r.servicos_que_comecam_no_mes_seguinte} serviço(s) começam a ser cobrados no mês seguinte` : ''}. Faturamento recalculado.` : 'Resposta registrada: sem implantação neste mês.')
      onClose()
    },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível registrar', 'error'),
  })
  const erro = tem === '' ? 'Responda se há implantação neste mês.'
    : tem === 'nao' ? null
    : !((dec(valor) ?? 0) > 0) ? 'Informe o valor da implantação.'
    : !modo ? 'Escolha se será faturada só a implantação ou também os serviços.'
    : modo === 'alguns' && !sel.size ? 'Marque os serviços que serão faturados junto com a implantação.' : null
  return (
    <Modal open onClose={onClose} size="md" title={`Implantação de ${mes} · contrato ${contrato}`}
      footer={<><Button onClick={onClose}>Cancelar</Button><Button variant="primary" loading={salva.isPending} disabled={!!erro} onClick={() => salva.mutate()}>Salvar e recalcular</Button></>}>
      <div className="space-y-4 text-[13px]">
        <fieldset className="space-y-1.5">
          <legend className="font-medium">1. Este contrato tem implantação a faturar em {mes}?</legend>
          <label className="flex items-center gap-2"><input type="radio" name="tem" checked={tem === 'sim'} onChange={() => setTem('sim')} />Sim, tem implantação neste mês</label>
          <label className="flex items-center gap-2"><input type="radio" name="tem" checked={tem === 'nao'} onChange={() => setTem('nao')} />Não, só o faturamento normal</label>
        </fieldset>

        {temCad && (
          <p className="rounded-lg border border-cyan-200 bg-cyan-50 px-3 py-2 text-cyan-900">
            No cadastro do contrato: implantação de <b>{brl(valorCad)}</b>{dataCad ? <> para faturar em <b>{dateBR(dataCad)}</b></> : ''}.
            {dataCad && !noMes && <> Ela está em outro mês; se você responder "Sim" para {mes}, a implantação passa para {mes}.</>}
          </p>
        )}

        {tem === 'sim' && (
          <>
            <Field label="Valor da implantação (R$) *" hint="Cobrança única, faturada por OS na aba Implantações (OS)."><Input inputMode="decimal" value={valor} onChange={(e) => { setMexeu(true); setValor(e.target.value) }} placeholder="0,00" className="sm:w-56" /></Field>
            <fieldset className="space-y-1.5">
              <legend className="font-medium">2. Em {mes} será faturada só a implantação, ou também outros serviços?</legend>
              <label className="flex items-start gap-2"><input type="radio" name="modo" className="mt-1" checked={modo === 'so_implantacao'} onChange={() => setModo('so_implantacao')} /><span><b>Só a implantação.</b> A mensalidade (serviços e kits) começa no mês seguinte.</span></label>
              <label className="flex items-start gap-2"><input type="radio" name="modo" className="mt-1" checked={modo === 'todos'} onChange={() => setModo('todos')} /><span><b>Implantação e todos os serviços</b> do contrato neste mês.</span></label>
              <label className="flex items-start gap-2"><input type="radio" name="modo" className="mt-1" checked={modo === 'alguns'} onChange={() => setModo('alguns')} /><span><b>Implantação e só alguns serviços</b> (os demais começam no mês seguinte).</span></label>
            </fieldset>
            {modo === 'alguns' && (
              <ul className="max-h-56 space-y-0.5 overflow-y-auto rounded-lg border border-ink-100 p-1">
                {servicos.map((s) => (
                  <li key={s.codigo}><label className="flex cursor-pointer items-center gap-2 rounded px-2 py-1 hover:bg-ink-50"><input type="checkbox" checked={sel.has(s.codigo)} onChange={() => alterna(s.codigo)} /><span className="font-medium">{s.codigo}</span><span className="min-w-0 flex-1 truncate text-ink-600">{s.nome}</span></label></li>
                ))}
                {!servicos.length && <li className="px-2 py-3 text-center text-ink-500">O contrato ainda não tem serviços cadastrados.</li>}
              </ul>
            )}
          </>
        )}
        <p className="rounded-lg bg-brand-25 px-3 py-2 text-ink-700">
          {tem === 'nao' ? 'Nada muda no cálculo; a pergunta deixa de aparecer para este contrato neste mês.'
            : modo === 'so_implantacao' ? `Só a implantação em ${mes}: o valor mensal do contrato fica zerado neste mês e a mensalidade passa a valer no mês seguinte.`
            : modo === 'todos' ? `Implantação e mensalidade em ${mes}: o cálculo continua como está.`
            : modo === 'alguns' ? `Em ${mes} cobram só os serviços marcados; os outros começam no mês seguinte.` : 'A resposta fica registrada no contrato, com o seu nome.'}
        </p>
        {erro && <p className="text-ink-500">{erro}</p>}
      </div>
    </Modal>
  )
}

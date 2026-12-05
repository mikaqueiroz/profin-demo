import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Download } from 'lucide-react'
import { useImplantacoesDoMes, SITUACAO_IMPLANTACAO, type ImplantacaoMes } from '@/data/contratoExtras'
import { getLinhasOmie } from '@/data/contratosCad'
import { getExtrasOmie } from '@/data/omiePadroes'
import { FaturarOs } from '@/features/contratos/AditivosAba'
import { baixarOrdensServicoOmie, montarOrdensServicoOmie } from '@/lib/omieOrdensServicoXlsx'
import { Badge, Button, Card, Empty, Spinner, Stat, td, th } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { brl, cn, competenciaLabel, dateBR, int, todayISO } from '@/lib/format'

/** Implantações do mês: faturamento separado da mensalidade, lançado com OS no Omie (planilha Omie_Ordens_Servico). */
export function ImplantacoesMes({ competencia, podeEditar, onAbrirContrato }: { competencia: string; podeEditar: boolean; onAbrirContrato: (contrato: string) => void }) {
  const qc = useQueryClient(); const toast = useToast()
  const q = useImplantacoesDoMes(competencia)
  const [faturando, setFaturando] = useState<ImplantacaoMes | null>(null)
  const [gerando, setGerando] = useState(false)
  const lista = q.data ?? []
  const aFaturar = lista.filter((i) => i.situacao === 'a_faturar')
  const atualiza = () => { void qc.invalidateQueries({ queryKey: ['contratos'] }); void qc.invalidateQueries({ queryKey: ['fat'] }) }

  const exportar = async () => {
    if (!aFaturar.length) return
    setGerando(true)
    try {
      const nums = [...new Set(aFaturar.map((i) => i.contrato))]
      const dados = await getLinhasOmie(nums); const extras = await getExtrasOmie(nums)
      const contratos = nums.map((n) => { const d = dados.find((x) => x.contrato === n); return { numero: n, vendedor: d?.vendedor ?? null, dia_faturamento: d?.dia_faturamento ?? null, projeto_omie: d?.projeto_omie ?? null } })
      const r = montarOrdensServicoOmie(aFaturar.map((i) => ({ id: i.id, contrato: i.contrato, cnpj: i.cnpj, cliente: i.cliente, tipo: i.tipo, modulo: i.modulo, valor: i.valor, faturar_em: i.faturar_em, observacao: i.observacao })), contratos, extras)
      await baixarOrdensServicoOmie(r, `omie-ordens-servico-v1.3.2-${todayISO()}.xlsx`)
      toast(`Planilha gerada: ${int(r.total)} OS · ${brl(r.valor)}${r.avisos.length ? ` · ${r.avisos[0]}` : ''}`, r.avisos.length ? 'error' : undefined)
    } catch (e) { toast(e instanceof Error ? e.message : 'Não foi possível gerar a planilha', 'error') } finally { setGerando(false) }
  }

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="A faturar por OS" value={int(aFaturar.length)} tone={aFaturar.length ? 'warn' : undefined} sub={brl(aFaturar.reduce((s, i) => s + i.valor, 0))} />
        <Stat label="Atrasadas" value={int(aFaturar.filter((i) => i.atrasada).length)} tone={aFaturar.some((i) => i.atrasada) ? 'danger' : undefined} sub="de meses anteriores, sem OS" />
        <Stat label="Faturadas no mês" value={int(lista.filter((i) => i.situacao === 'faturada').length)} tone="ok" sub={brl(lista.filter((i) => i.situacao === 'faturada').reduce((s, i) => s + i.valor, 0))} />
        <Stat label="Mês" value={competenciaLabel(competencia)} sub="a implantação é separada da mensalidade" />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-auto text-[13px] text-ink-600">Cada implantação vira uma <b>OS</b> no Omie, com os dados fiscais do serviço Implantação (SRV00010). Depois de lançar, informe o número da OS.</p>
        <Button variant="primary" loading={gerando} disabled={!aFaturar.length} onClick={() => void exportar()}><Download className="size-4" aria-hidden />Gerar planilha de OS para o Omie ({int(aFaturar.length)})</Button>
      </div>
      <Card className="overflow-hidden">
        {q.isLoading ? <Spinner /> : !lista.length ? <Empty title="Nenhuma implantação para este mês">Registre em Contratos › ficha › Aditivos e implantação (módulo novo ou outra) ou informe a implantação do início do contrato.</Empty> : (
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead><tr className="border-b border-ink-100 bg-brand-25"><th className={th}>Cliente</th><th className={th}>Contrato</th><th className={th}>Tipo</th><th className={cn(th, 'text-right')}>Valor</th><th className={th}>Mês</th><th className={th}>Validade</th><th className={th}>Situação</th><th /></tr></thead>
              <tbody>
                {lista.map((i) => (
                  <tr key={i.id} className="border-b border-ink-100 last:border-0">
                    <td className={cn(td, 'font-medium')}>{i.cliente ?? '—'}</td>
                    <td className={cn(td, 'tabular')}><button type="button" className="text-brand-700 hover:underline" onClick={() => onAbrirContrato(i.contrato)}>{i.contrato}</button></td>
                    <td className={td}>{i.tipo}{i.modulo && i.modulo !== 'Implantação' ? ` · ${i.modulo}` : ''}</td>
                    <td className={cn(td, 'tabular text-right font-semibold')}>{brl(i.valor)}</td>
                    <td className={td}>{competenciaLabel(i.faturar_em)}{i.atrasada && <Badge tone="danger" className="ml-1.5">atrasada</Badge>}</td>
                    <td className={cn(td, 'tabular')}>{i.valido_ate ? dateBR(i.valido_ate) : '—'}{i.expirada && <Badge tone="danger" className="ml-1.5">vencida</Badge>}</td>
                    <td className={td}><Badge tone={SITUACAO_IMPLANTACAO[i.situacao].tom}>{SITUACAO_IMPLANTACAO[i.situacao].rotulo}</Badge>{i.os_numero && <span className="ml-1.5 text-[12px] text-ink-600">OS {i.os_numero}</span>}</td>
                    <td className={cn(td, 'text-right')}>{podeEditar && i.situacao === 'a_faturar' && <Button size="sm" onClick={() => setFaturando(i)}>Faturada por OS…</Button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {faturando && <FaturarOs implantacao={faturando} onClose={() => setFaturando(null)} onSalvo={atualiza} />}
    </div>
  )
}

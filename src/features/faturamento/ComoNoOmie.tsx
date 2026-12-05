import { Modal, Spinner, ErrorState, Button } from '@/components/ui'
import { useContratoComoOmie, type LinhaComoOmie } from '@/data/faturamentoCalc'
import { brl } from '@/lib/format'
import { aba, exportarXlsxAbas } from '@/lib/exportXlsx'

const dataBr = (d: string | null) => (d ? d.slice(0, 10).split('-').reverse().join('/') : '—')
const qtdBr = (n: number) => n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })

function Campo({ rotulo, valor, className = '' }: { rotulo: string; valor: string; className?: string }) {
  return (
    <div className={`rounded-lg border border-ink-200 px-3 py-1.5 ${className}`}>
      <div className="text-[11px] text-ink-500">{rotulo}</div>
      <div className="text-[13px] text-ink-900">{valor}</div>
    </div>
  )
}

/** Janela “Como fica no Omie”: o contrato do ProFin (cálculo do mês) no formato da tela de contrato de serviço do Omie. Só leitura. */
export function ComoNoOmie({ contrato, competencia, onClose }: { contrato: string; competencia: string; onClose: () => void }) {
  const q = useContratoComoOmie(contrato, competencia)
  const d = q.data
  const exportar = () => {
    if (!d) return
    void exportarXlsxAbas(`contrato-${contrato.replace('/', '-')}-como-no-omie-${competencia.slice(0, 7)}.xlsx`, [
      aba('Lista dos serviços', d.linhas as LinhaComoOmie[], [
        { titulo: 'Descrição', valor: (l) => l.descricao }, { titulo: 'Quantidade', valor: (l) => l.quantidade }, { titulo: 'Valor unitário', valor: (l) => l.valor_unitario },
        { titulo: 'Desconto', valor: (l) => l.desconto }, { titulo: 'Valor total', valor: (l) => l.valor_total },
      ]),
    ])
  }
  return (
    <Modal open onClose={onClose} size="xl" title={`Contrato de Serviço Nº ${contrato} · como fica no Omie`}
      footer={<><Button onClick={exportar} disabled={!d}>Exportar Excel</Button><Button variant="primary" onClick={onClose}>Fechar</Button></>}>
      {q.isLoading ? <Spinner /> : q.error || !d ? <ErrorState error={q.error ?? new Error('Não foi possível montar o contrato')} retry={() => void q.refetch()} /> : (
        <div className="space-y-4">
          <p className="text-[12.5px] text-ink-600">Cálculo de {competencia.slice(5, 7)}/{competencia.slice(0, 4)} no formato da tela de contrato do Omie: as faixas viram linhas de serviço (piso + placa adicional) e o total é o valor calculado do contrato. O desconto não é lançado no Omie (nem em % nem em R$): vai embutido no valor unitário.</p>
          <div className="grid gap-2 md:grid-cols-4">
            <Campo className="md:col-span-2" rotulo="Cliente" valor={d.cabecalho.cliente ?? '—'} />
            <Campo rotulo="Nº do contrato" valor={d.cabecalho.contrato} />
            <Campo rotulo="Tipo de faturamento" valor={d.cabecalho.tipo_faturamento ?? '—'} />
            <Campo rotulo="Vigência inicial" valor={dataBr(d.cabecalho.vigencia_inicial)} />
            <Campo rotulo="Vigência final" valor={dataBr(d.cabecalho.vigencia_final)} />
            <Campo rotulo="Dia de faturamento" valor={d.cabecalho.dia_faturamento != null ? String(d.cabecalho.dia_faturamento) : '—'} />
            <Campo rotulo="% do desconto" valor={`${qtdBr(d.totais.percentual_desconto)}%`} />
          </div>
          <div className="grid gap-4 md:grid-cols-[1fr_16rem]">
            <div className="overflow-x-auto rounded-lg border border-ink-200">
              <table className="w-full text-[12.5px]">
                <thead className="bg-ink-50 text-left text-[11.5px] uppercase text-ink-500">
                  <tr><th className="px-3 py-2">Descrição</th><th className="px-3 py-2 text-right">Quantidade</th><th className="px-3 py-2 text-right">Valor unitário</th><th className="px-3 py-2 text-right">Desconto</th><th className="px-3 py-2 text-right">Valor total</th></tr>
                </thead>
                <tbody>
                  {d.linhas.length === 0 && <tr><td colSpan={5} className="px-3 py-4 text-center text-ink-500">Nenhum serviço cobrando neste mês.</td></tr>}
                  {d.linhas.map((l, i) => (
                    <tr key={i} className="border-t border-ink-100">
                      <td className="px-3 py-2">{l.descricao}{l.codigo_produto && <span className="ml-2 text-[11px] text-ink-400">{l.codigo_produto}</span>}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{qtdBr(l.quantidade)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{brl(l.valor_unitario)}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{l.desconto ? brl(l.desconto) : '—'}</td>
                      <td className="px-3 py-2 text-right font-medium tabular-nums">{brl(l.valor_total)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="space-y-3">
            <div className="h-fit space-y-1 rounded-lg border border-ink-200 p-3 text-[13px]">
              <div className="flex justify-between"><span>Serviços:</span><b className="tabular-nums">{brl(d.totais.servicos)}</b></div>
              <div className="flex justify-between text-ink-500"><span>Descontos:</span><span className="tabular-nums">{brl(d.totais.descontos)}</span></div>
              <div className="flex justify-between text-ink-500"><span>Despesas Reembolsáveis:</span><span className="tabular-nums">{brl(0)}</span></div>
              <div className="flex justify-between text-ink-500"><span>Produtos:</span><span className="tabular-nums">{brl(0)}</span></div>
              <div className="mt-2 flex justify-between border-t border-ink-200 pt-2"><b>Valor Total:</b><b className="tabular-nums">{brl(d.totais.total)}</b></div>
            </div>
            {(d.totais.desconto_embutido ?? 0) > 0 && (
              <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-[12.5px] text-amber-900">
                Desconto de <b>{qtdBr(d.totais.percentual_embutido ?? 0)}%</b> ({brl(d.totais.desconto_embutido)}) já está embutido nos valores unitários acima. No Omie lance o preço líquido, sem percentual nem valor de desconto, para o imposto não incidir sobre o valor bruto.
              </p>
            )}
            </div>
          </div>
        </div>
      )}
    </Modal>
  )
}

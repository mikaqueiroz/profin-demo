import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Download, FileDown, Upload } from 'lucide-react'
import { cargaServicosOmie, somaCarga, type ResultadoCargaOmie } from '@/data/contratosCad'
import { Badge, Button, Modal, Progress } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { lerPlanilha } from '@/features/importacao/importar'
import { aba, exportarXlsxAbas } from '@/lib/exportXlsx'
import { formataDocumento } from '@/lib/omieClientesXlsx'
import { lotesPorCliente, parseContratosPorServico, parseServicosPorContrato, type LinhaServicoOmie } from '@/lib/omieServicosXlsx'
import { int } from '@/lib/format'
import { ImportarServicosPorContrato } from './ImportarServicosPorContrato'
import { invalidarContrato } from '@/data/invalidar'

/** Lança no cadastro os clientes e os serviços do relatório “Contratos por Serviço” do Omie. Primeiro simula (nada é gravado) e mostra o que vai acontecer e o que fica pendente. */
export function ImportarServicosOmie({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient()
  const toast = useToast()
  const arquivo = useRef<HTMLInputElement>(null)
  const [linhas, setLinhas] = useState<LinhaServicoOmie[]>([])
  const [nome, setNome] = useState('')
  const [prog, setProg] = useState<{ pct: number; etapa: string } | null>(null)
  const [res, setRes] = useState<ResultadoCargaOmie | null>(null)
  const [erro, setErro] = useState('')
  const [porContrato, setPorContrato] = useState(false)
  const [arquivoNovo, setArquivoNovo] = useState<File | undefined>(undefined)

  const roda = async (ls: LinhaServicoOmie[], aplicar: boolean) => {
    const lotes = lotesPorCliente(ls, 300); const rs: ResultadoCargaOmie[] = []
    for (let i = 0; i < lotes.length; i++) {
      setProg({ pct: 10 + Math.round((i / lotes.length) * 88), etapa: `${aplicar ? 'Lançando' : 'Simulando'} (${int(i + 1)} de ${int(lotes.length)})` })
      rs.push(await cargaServicosOmie(lotes[i], aplicar))
    }
    return somaCarga(rs)
  }

  const escolher = async (f: File) => {
    setErro(''); setRes(null); setNome(f.name); setProg({ pct: 5, etapa: 'Lendo o relatório' })
    try {
      const rows = await lerPlanilha(f)
      // relatório com o número do contrato, quantidade e valor unitário: segue pelo lançamento por contrato
      const porNumero = parseServicosPorContrato(rows)
      if (!porNumero.erro) { setArquivoNovo(f); setPorContrato(true); return }
      if (porNumero.erro.startsWith('Faltam')) { setErro(porNumero.erro); setLinhas([]); return }
      const p = parseContratosPorServico(rows)
      if (p.erro) { setErro(p.erro); setLinhas([]); return }
      if (!p.linhas.length) { setErro('Nenhum serviço com valor foi encontrado no relatório.'); setLinhas([]); return }
      setLinhas(p.linhas)
      setRes(await roda(p.linhas, false))
    } catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível ler o relatório.') } finally { setProg(null); if (arquivo.current) arquivo.current.value = '' }
  }

  const lancar = async () => {
    setErro(''); setProg({ pct: 5, etapa: 'Lançando no cadastro' })
    try {
      const r = await roda(linhas, true)
      setRes(r)
      await invalidarContrato(qc)
      toast(`Lançado: ${int(r.clientes_novos)} cliente(s) novo(s) e ${int(r.servicos_novos)} serviço(s) em ${int(r.contratos_com_servicos)} contrato(s); ${int(r.a_validar)} item(ns) ficaram para validar.`)
    } catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível lançar.') } finally { setProg(null) }
  }

  const baixarPendencias = async () => {
    if (!res) return
    await exportarXlsxAbas('pendencias-relatorio-omie', [
      aba('Sem contrato ativo', res.sem_contrato_ativo, [{ titulo: 'CNPJ/CPF', valor: (x) => formataDocumento(x.cnpj), largura: 22 }, { titulo: 'Cliente', valor: (x) => x.cliente, largura: 44 }]),
      aba('Vários contratos ativos', res.varios_contratos, [{ titulo: 'CNPJ/CPF', valor: (x) => formataDocumento(x.cnpj), largura: 22 }, { titulo: 'Cliente', valor: (x) => x.cliente, largura: 44 }, { titulo: 'Contratos ativos', valor: (x) => x.contratos.join(' · '), largura: 40 }]),
      aba('Implantação', res.implantacoes, [{ titulo: 'CNPJ/CPF', valor: (x) => formataDocumento(x.cnpj), largura: 22 }, { titulo: 'Contrato', valor: (x) => x.contrato }, { titulo: 'Valor', valor: (x) => x.valor }]),
      aba('Sem faixa base', res.sem_base, [{ titulo: 'CNPJ/CPF', valor: (x) => formataDocumento(x.cnpj), largura: 22 }, { titulo: 'Contrato', valor: (x) => x.contrato }, { titulo: 'Serviço', valor: (x) => x.codigo }, { titulo: 'Motivo', valor: (x) => x.motivo, largura: 50 }]),
      aba('CNPJ inválido', res.cnpj_invalido, [{ titulo: 'CNPJ/CPF', valor: (x) => x.cnpj, largura: 22 }, { titulo: 'Cliente', valor: (x) => x.cliente, largura: 44 }]),
    ])
  }

  if (porContrato) return <ImportarServicosPorContrato onClose={onClose} arquivoInicial={arquivoNovo} />
  const pend = res ? res.sem_contrato_ativo.length + res.varios_contratos.length + res.implantacoes.length + res.sem_base.length + res.cnpj_invalido.length : 0
  return (
    <Modal open onClose={onClose} size="lg" title="Lançar clientes e serviços do Omie"
      footer={<><Button onClick={onClose}>Fechar</Button><Button onClick={() => setPorContrato(true)} title="Relatório com Contrato, Quantidade de Itens e Valor Unitário: liga pelo número do contrato e lança as faixas">Lançar por número do contrato…</Button>{res && pend > 0 && <Button onClick={() => void baixarPendencias()}><FileDown className="size-4" aria-hidden />Baixar pendências</Button>}
        {res && !res.aplicado && <Button variant="primary" loading={!!prog} disabled={!res.clientes_novos && !res.servicos_novos} onClick={() => void lancar()}><Download className="size-4" aria-hidden />Lançar no cadastro</Button>}</>}>
      <div className="space-y-4 text-[13px]">
        <p className="text-ink-600">Use o relatório <b>“Contratos por Serviço”</b> do Omie (contratos ativos). Como ele não traz o número do contrato, os serviços entram no <b>contrato ativo do mesmo CNPJ</b>; cliente com mais de um contrato ativo ou sem contrato ativo vai para as pendências. Serviço que o contrato já tem não é alterado. O que o relatório não informa (valor da placa adicional, quantidade de kits, “fixo ou por placa”) entra marcado <b>para validar</b> no contrato.</p>
        <div className="flex flex-wrap items-center gap-2">
          <input ref={arquivo} type="file" accept=".xlsx,.xls" className="sr-only" aria-label="Relatório Contratos por Serviço" onChange={(ev) => { const f = ev.target.files?.[0]; if (f) void escolher(f) }} />
          <Button loading={!!prog} onClick={() => arquivo.current?.click()}><Upload className="size-4" aria-hidden />{nome ? 'Escolher outro relatório' : 'Escolher o relatório'}</Button>
          {nome && <span className="text-ink-500">{nome} · {int(linhas.length)} linha(s) de serviço</span>}
        </div>
        {prog && <div><div className="mb-1 text-ink-600">{prog.etapa}</div><Progress value={prog.pct} target={100} /></div>}
        {erro && <p className="rounded-lg border border-danger-200 bg-danger-50 p-2.5 text-danger-700" role="alert">{erro}</p>}
        {res && (
          <div className="space-y-3 rounded-lg border border-ink-100 p-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone={res.aplicado ? 'ok' : 'brand'}>{res.aplicado ? 'Lançado' : 'Simulação: nada foi gravado'}</Badge>
              <Badge tone="neutral">{int(res.cnpjs)} cliente(s) no relatório</Badge>
            </div>
            <ul className="grid gap-1 sm:grid-cols-2">
              <li><b>{int(res.clientes_novos)}</b> cliente(s) novo(s) · {int(res.clientes_existentes)} já cadastrado(s)</li>
              <li><b>{int(res.servicos_novos)}</b> serviço(s) a lançar em <b>{int(res.contratos_com_servicos)}</b> contrato(s)</li>
              <li>{int(res.servicos_ja_cadastrados)} serviço(s) já estão no contrato (não mudam)</li>
              <li><b>{int(res.a_validar)}</b> item(ns) ficam para validar{res.kits ? ` · ${int(res.kits)} kit(s) de aferição` : ''}</li>
            </ul>
            {pend > 0 && (
              <div className="space-y-1 text-orange-800">
                <p className="font-medium">Pendências (nada foi lançado para elas):</p>
                <ul className="list-inside list-disc">
                  {res.sem_contrato_ativo.length > 0 && <li>{int(res.sem_contrato_ativo.length)} cliente(s) sem contrato ativo no ProFin (importe antes o relatório de Contratos e Serviços)</li>}
                  {res.varios_contratos.length > 0 && <li>{int(res.varios_contratos.length)} cliente(s) com mais de um contrato ativo: escolha o contrato na ficha</li>}
                  {res.implantacoes.length > 0 && <li>{int(res.implantacoes.length)} implantação(ões): é cobrança única, lance no contrato</li>}
                  {res.sem_base.length > 0 && <li>{int(res.sem_base.length)} serviço(s) só com placa adicional, sem a faixa base</li>}
                  {res.cnpj_invalido.length > 0 && <li>{int(res.cnpj_invalido.length)} CNPJ/CPF inválido(s)</li>}
                </ul>
              </div>
            )}
            {res.aplicado && <p className="text-cyan-800">Abra <b>Contratos</b> e marque “Validar cadastro” para ver os itens que precisam de conferência.</p>}
          </div>
        )}
      </div>
    </Modal>
  )
}

import { useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Download, FileDown, Upload } from 'lucide-react'
import { cargaServicosPorContrato, somaPorContrato, type ResultadoPorContrato } from '@/data/contratosCad'
import { Badge, Button, Modal, Progress, Select } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { lerPlanilha } from '@/features/importacao/importar'
import { useCatalogoServicos } from '@/features/faturamento/CampoServico'
import { aba, exportarXlsxAbas } from '@/lib/exportXlsx'
import { lotesPorContrato, parseServicosPorContrato, type LinhaServicoContrato } from '@/lib/omieServicosXlsx'
import { brl, int } from '@/lib/format'
import { invalidarContrato } from '@/data/invalidar'

/** Mesmo critério do banco (_srv_nome_norm): sem acento, sem “Prometa” no início e só letras e números. */
const normNome = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/^\s*\d+\s*-\s*/, '').replace(/^\s*(prometa\s*[:-]?\s*)?(modulo\b\s*)?/, '').replace(/[^a-z0-9]/g, '')

/**
 * Lança os serviços do relatório “Contratos por Serviço” (com número do contrato, quantidade e valor unitário) nos contratos do ProFin.
 * Primeiro simula (nada é gravado) e mostra as validações; só depois lança. Serviço que o contrato já tem não muda.
 */
export function ImportarServicosPorContrato({ onClose, arquivoInicial }: { onClose: () => void; arquivoInicial?: File }) {
  const qc = useQueryClient()
  const toast = useToast()
  const arquivo = useRef<HTMLInputElement>(null)
  const catalogo = useCatalogoServicos()
  const [linhas, setLinhas] = useState<LinhaServicoContrato[]>([])
  const [nome, setNome] = useState('')
  const [prog, setProg] = useState<{ pct: number; etapa: string } | null>(null)
  const [res, setRes] = useState<ResultadoPorContrato | null>(null)
  const [mapa, setMapa] = useState<Record<string, string>>({})
  const [erro, setErro] = useState('')

  const roda = async (ls: LinhaServicoContrato[], aplicar: boolean, m: Record<string, string>) => {
    const lotes = lotesPorContrato(ls, 250); const rs: ResultadoPorContrato[] = []
    for (let i = 0; i < lotes.length; i++) {
      setProg({ pct: 10 + Math.round((i / lotes.length) * 88), etapa: `${aplicar ? 'Lançando' : 'Validando'} (${int(i + 1)} de ${int(lotes.length)})` })
      rs.push(await cargaServicosPorContrato(lotes[i], aplicar, m))
    }
    return somaPorContrato(rs)
  }
  const escolher = async (f: File) => {
    setErro(''); setRes(null); setMapa({}); setNome(f.name); setProg({ pct: 5, etapa: 'Lendo o relatório' })
    try {
      const p = parseServicosPorContrato(await lerPlanilha(f))
      if (p.erro) { setErro(p.erro); setLinhas([]); return }
      if (!p.linhas.length) { setErro('Nenhum serviço foi encontrado no relatório.'); setLinhas([]); return }
      setLinhas(p.linhas)
      let r = await roda(p.linhas, false, {})
      // nomes sem código que o catálogo reconhece (o embutido também): já entram na validação, sem o usuário precisar escolher
      const auto: Record<string, string> = {}
      for (const d of r.servico_sem_codigo) { const c = catalogo.find((x) => normNome(x.nome) === d.norm); if (c) auto[d.norm] = c.codigo }
      if (Object.keys(auto).length) { setMapa(auto); r = await roda(p.linhas, false, auto) }
      setRes(r)
    } catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível ler o relatório.') } finally { setProg(null); if (arquivo.current) arquivo.current.value = '' }
  }
  const simularDeNovo = async () => {
    setErro(''); setProg({ pct: 5, etapa: 'Validando com os códigos informados' })
    try { setRes(await roda(linhas, false, mapa)) } catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível validar.') } finally { setProg(null) }
  }
  const lancar = async () => {
    setErro(''); setProg({ pct: 5, etapa: 'Lançando nos contratos' })
    try {
      const r = await roda(linhas, true, mapa)
      setRes(r)
      await invalidarContrato(qc)
      toast(`Lançado: ${int(r.servicos_novos)} serviço(s) em ${int(r.contratos_com_servicos_lancados)} contrato(s); ${int(r.a_validar)} ficaram com a 2ª faixa para validar.`)
    } catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível lançar.') } finally { setProg(null) }
  }

  // nomes sem código, agrupados: um seletor por nome, já sugerindo o do catálogo quando o nome bate
  // arquivo já escolhido no modal anterior: valida logo ao abrir
  useEffect(() => { if (arquivoInicial) void escolher(arquivoInicial) }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const desconhecidos = useMemo(() => {
    const m = new Map<string, { nome: string; norm: string; contratos: Set<string> }>()
    for (const d of res?.servico_sem_codigo ?? []) { const x = m.get(d.norm) ?? { nome: d.nome, norm: d.norm, contratos: new Set<string>() }; x.contratos.add(d.contrato); m.set(d.norm, x) }
    return [...m.values()].sort((a, b) => b.contratos.size - a.contratos.size)
  }, [res])
  const sugestao = (n: string) => catalogo.find((c) => normNome(c.nome) === normNome(n))?.codigo ?? ''

  const baixar = async () => {
    if (!res) return
    await exportarXlsxAbas('conferencia-servicos-por-contrato', [
      aba('Serviços a lançar', res.novos, [{ titulo: 'Contrato', valor: (x) => x.contrato }, { titulo: 'Código', valor: (x) => x.codigo }, { titulo: 'Serviço', valor: (x) => x.servico, largura: 46 }, { titulo: 'Modo', valor: (x) => x.modo }, { titulo: 'Como fica', valor: (x) => x.detalhe, largura: 60 }, { titulo: 'Pendente de validar', valor: (x) => x.validar, largura: 70 }]),
      aba('Contrato inexistente', res.sem_contrato, [{ titulo: 'Contrato', valor: (x) => x.contrato }, { titulo: 'Cliente', valor: (x) => x.cliente, largura: 44 }, { titulo: 'Valor no relatório', valor: (x) => x.valor }]),
      aba('Contrato cancelado', res.contrato_cancelado, [{ titulo: 'Contrato', valor: (x) => x.contrato }, { titulo: 'Cliente no relatório', valor: (x) => x.cliente, largura: 44 }, { titulo: 'Cliente no ProFin', valor: (x) => x.sistema, largura: 44 }]),
      aba('Cliente diferente', res.cliente_divergente, [{ titulo: 'Contrato', valor: (x) => x.contrato }, { titulo: 'Cliente no relatório', valor: (x) => x.relatorio, largura: 44 }, { titulo: 'Cliente no ProFin', valor: (x) => x.sistema, largura: 44 }]),
      aba('Valor diferente', res.valor_divergente, [{ titulo: 'Contrato', valor: (x) => x.contrato }, { titulo: 'Cliente', valor: (x) => x.cliente, largura: 44 }, { titulo: 'Soma do relatório', valor: (x) => x.relatorio }, { titulo: 'Valor mensal no ProFin', valor: (x) => x.sistema }, { titulo: 'Diferença', valor: (x) => Math.round((x.relatorio - x.sistema) * 100) / 100 }]),
      aba('Serviço sem código', res.servico_sem_codigo, [{ titulo: 'Serviço no relatório', valor: (x) => x.nome, largura: 54 }, { titulo: 'Contrato', valor: (x) => x.contrato }]),
      aba('Conflitos', res.conflitos, [{ titulo: 'Contrato', valor: (x) => x.contrato }, { titulo: 'Código', valor: (x) => x.codigo }, { titulo: 'Serviço', valor: (x) => x.servico, largura: 44 }, { titulo: 'Motivo', valor: (x) => x.motivo, largura: 90 }]),
      aba('Serviço cancelado', res.servicos_cancelados, [{ titulo: 'Contrato', valor: (x) => x.contrato }, { titulo: 'Código', valor: (x) => x.codigo }, { titulo: 'Serviço', valor: (x) => x.servico, largura: 44 }, { titulo: 'Cancelado em', valor: (x) => x.cancelado_em }, { titulo: 'Motivo', valor: (x) => x.motivo, largura: 40 }]),
      aba('Implantação', res.implantacoes, [{ titulo: 'Contrato', valor: (x) => x.contrato }, { titulo: 'Valor', valor: (x) => x.valor }]),
    ])
  }

  const avisos = res ? res.sem_contrato.length + res.contrato_cancelado.length + res.cliente_divergente.length + res.valor_divergente.length + res.servico_sem_codigo.length + res.conflitos.length + res.implantacoes.length + res.servicos_cancelados.length : 0
  const mapeados = Object.values(mapa).filter(Boolean).length
  return (
    <Modal open onClose={onClose} size="xl" title="Lançar serviços nos contratos (por número do contrato)"
      footer={<><Button onClick={onClose}>Fechar</Button>{res && <Button onClick={() => void baixar()}><FileDown className="size-4" aria-hidden />Baixar conferência</Button>}
        {res && !res.aplicado && <Button variant="primary" loading={!!prog} disabled={!res.servicos_novos} onClick={() => void lancar()}><Download className="size-4" aria-hidden />Lançar {int(res.servicos_novos)} serviço(s)</Button>}</>}>
      <div className="space-y-4 text-[13px]">
        <div className="space-y-1 text-ink-600">
          <p>Use o relatório <b>“Contratos por Serviço”</b> do Omie com as colunas <b>Contrato, Descrição do Serviço, Quantidade de Itens, Valor Unitário e Total do Serviço</b>. Cada linha é ligada ao contrato <b>pelo número</b>; o serviço que o contrato já tem <b>não muda</b>, e o que falta é acrescentado.</p>
          <p>Faixas: <b>“ATÉ N PLACAS”</b> vira a 1ª faixa (valor fixo até N placas, já validada) e <b>“PLACA ADICIONAL”</b> é o indício da 2ª faixa (valor por placa adicional). Sem linha de placa adicional, <b>só a 2ª faixa fica pendente</b> em “Validar cadastro”.</p>
        </div>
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
              <Badge tone={res.aplicado ? 'ok' : 'brand'}>{res.aplicado ? 'Lançado' : 'Validação: nada foi gravado'}</Badge>
              <Badge tone="neutral">{int(res.contratos)} contrato(s) no relatório · {int(res.contratos_encontrados)} no ProFin</Badge>
            </div>
            <ul className="grid gap-1 sm:grid-cols-2">
              <li><b>{int(res.servicos_novos)}</b> serviço(s) {res.aplicado ? 'lançados' : 'a lançar'} em <b>{int(res.contratos_com_servicos_lancados)}</b> contrato(s)</li>
              <li><b>{int(res.contratos_sem_servico)}</b> contrato(s) estavam sem nenhum serviço · <b>{int(res.contratos_completados)}</b> já tinham e foram completados</li>
              <li>{int(res.servicos_ja_cadastrados)} serviço(s) já estão no contrato (não mudam)</li>
              <li>Faixas: <b>{int(res.faixas_com_indicio)}</b> com a 2ª faixa do relatório · <b>{int(res.faixas_2a_pendente)}</b> só com a 1ª (2ª pendente)</li>
              <li>{int(res.kits)} serviço(s) de kit de aferição · <b>{int(res.a_validar)}</b> item(ns) em “validar”</li>
            </ul>
            {desconhecidos.length > 0 && (
              <div className="space-y-2 rounded-lg border border-orange-200 bg-orange-50 p-3">
                <p className="font-medium text-orange-900">{int(desconhecidos.length)} nome(s) de serviço sem código no catálogo: informe o código (SRV) de cada um e valide de novo. Os sem código não são lançados.</p>
                <div className="space-y-1.5">
                  {desconhecidos.map((d) => (
                    <div key={d.norm} className="flex flex-wrap items-center gap-2">
                      <span className="min-w-72 flex-1">{d.nome} <span className="text-ink-500">({int(d.contratos.size)} contrato(s))</span></span>
                      <Select aria-label={`Código de ${d.nome}`} className="w-72" value={mapa[d.norm] ?? sugestao(d.nome)} onChange={(e) => setMapa((m) => ({ ...m, [d.norm]: e.target.value }))}>
                        <option value="">— escolher o serviço —</option>{catalogo.map((c) => <option key={c.codigo} value={c.codigo}>{c.codigo} · {c.nome}</option>)}
                      </Select>
                    </div>))}
                </div>
                <Button size="sm" loading={!!prog} onClick={() => { setMapa((m) => { const n = { ...m }; for (const d of desconhecidos) if (!n[d.norm]) { const s = sugestao(d.nome); if (s) n[d.norm] = s } return n }); void simularDeNovo() }}>
                  Validar de novo com os códigos{mapeados ? ` (${int(mapeados)} informado(s))` : ''}</Button>
              </div>)}
            {avisos > 0 && (
              <div className="space-y-1 text-orange-800">
                <p className="font-medium">Validações (detalhes na planilha “Baixar conferência”):</p>
                <ul className="list-inside list-disc">
                  {res.sem_contrato.length > 0 && <li>{int(res.sem_contrato.length)} contrato(s) do relatório não existem no ProFin ({brl(res.sem_contrato.reduce((s, x) => s + Number(x.valor), 0))}/mês): importe antes “Contratos e Serviços”. Não foram lançados.</li>}
                  {res.contrato_cancelado.length > 0 && <li>{int(res.contrato_cancelado.length)} contrato(s) estão cancelados no ProFin e ativos no Omie: não foram lançados; confira a situação.</li>}
                  {res.cliente_divergente.length > 0 && <li>{int(res.cliente_divergente.length)} contrato(s) com nome de cliente diferente entre o relatório e o ProFin.</li>}
                  {res.valor_divergente.length > 0 && <li>{int(res.valor_divergente.length)} contrato(s) em que a soma dos serviços do relatório difere do valor mensal do contrato (R$ 1,00 ou mais).</li>}
                  {res.conflitos.length > 0 && <li>{int(res.conflitos.length)} serviço(s) com conflito (mais de uma linha base, só placa adicional ou base sem “ATÉ N PLACAS” com placa adicional): não foram lançados.</li>}
                  {res.servicos_cancelados.length > 0 && <li>{int(res.servicos_cancelados.length)} serviço(s) cancelados no contrato continuam no relatório do Omie: não foram lançados de novo (para voltar, reative na ficha do contrato).</li>}
                  {res.implantacoes.length > 0 && <li>{int(res.implantacoes.length)} implantação(ões): é cobrança única, não vira serviço do contrato.</li>}
                </ul>
              </div>)}
            {res.aplicado && <p className="text-cyan-800">Abra <b>Contratos</b> e marque “Validar cadastro” para ver as 2ªs faixas pendentes.</p>}
          </div>
        )}
      </div>
    </Modal>
  )
}

import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { CheckCheck, Download, History, ListChecks, Users } from 'lucide-react'
import { getLinhasOmie } from '@/data/contratosCad'
import { Badge, Button, Modal } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { int } from '@/lib/format'
import { baixarModeloOmie, montarModeloOmie, PADROES_OMIE } from '@/lib/omieContratosXlsx'
import { PadroesOmieModal } from './DadosOmie'
import { EnviosOmieModal } from './EnviosOmie'
import { baixarClientesOmie, montarClientesOmie } from '@/lib/omieClientesXlsx'
import { confirmarExportacao, conferirEnvio, prepararContratos, prepararEmpresas, registrarExportacao, type TipoEnvio } from '@/data/omieEnvio'
import { resumoEnvio, type ItemEnvio } from '@/lib/omieEnvio'
import { invalidarContrato } from '@/data/invalidar'

type Modo = 'alterados' | 'todos'
interface Registro { id: number; tipo: TipoEnvio; qtd: number; confirmado: boolean }
const hoje = () => new Date().toISOString().slice(0, 10)

/** Gera a planilha de importação de contratos do Omie (modelo v1.5.1) e a de empresas (v1.5.17) com os da lista, e registra cada envio: por padrão só o que é novo ou mudou desde o último envio confirmado. */
export function ExportarOmie({ numeros, onClose }: { numeros: string[]; onClose: () => void }) {
  const toast = useToast()
  const qc = useQueryClient()
  const [modo, setModo] = useState<Modo>('alterados')
  const [padroes, setPadroes] = useState(false)
  const [envios, setEnvios] = useState(false)
  const [ocupado, setOcupado] = useState<null | 'conferir' | 'contratos' | 'empresas' | 'confirmar'>(null)
  const [conferencia, setConferencia] = useState<{ contratos: ItemEnvio[]; empresas: ItemEnvio[] } | null>(null)
  const [resumo, setResumo] = useState<{ contratos: number; servicos: number; avisos: string[] } | null>(null)
  const [avisosEmpresas, setAvisosEmpresas] = useState<string[]>([])
  const [registros, setRegistros] = useState<Registro[]>([])
  const erro = (e: unknown, padrao: string) => toast(e instanceof Error ? e.message : padrao, 'error')

  const conferir = async () => {
    setOcupado('conferir')
    try {
      const p = await prepararContratos(numeros); const e = await prepararEmpresas(p.dados)
      setConferencia({ contratos: await conferirEnvio('contratos', p.hashes), empresas: await conferirEnvio('empresas', e.hashes) })
    } catch (x) { erro(x, 'Não foi possível conferir o que mudou') } finally { setOcupado(null) }
  }
  const registra = async (tipo: TipoEnvio, arquivo: string, itens: ItemEnvio[], opcoes: Record<string, unknown>) => {
    const id = await registrarExportacao(tipo, modo, arquivo, itens, opcoes)
    setRegistros((r) => [...r.filter((x) => x.tipo !== tipo), { id, tipo, qtd: itens.length, confirmado: false }])
  }
  const gera = async () => {
    setOcupado('contratos')
    try {
      const p = await prepararContratos(numeros)
      const itens = await conferirEnvio('contratos', p.hashes)
      const levar = itens.filter((i) => modo === 'todos' || i.situacao !== 'igual')
      if (!levar.length) { toast('Nada novo ou alterado nos contratos desde o último envio.'); return }
      const manter = new Set(levar.map((i) => i.chave))
      let dados = p.dados.filter((d) => manter.has(d.contrato))
      const extras = p.extras
      const r = montarModeloOmie(dados, PADROES_OMIE, extras)
      const arquivo = `omie-contratos-v1.5.1-${hoje()}.xlsx`
      await baixarModeloOmie(r, arquivo)
      await registra('contratos', arquivo, levar, {})
      setResumo({ contratos: r.contratos, servicos: r.servicos, avisos: r.avisos })
      toast(`Planilha gerada: ${int(r.contratos)} contrato(s), ${int(r.servicos)} serviço(s)`)
    } catch (x) { erro(x, 'Não foi possível gerar a planilha') } finally { setOcupado(null) }
  }
  // empresas dos contratos (uma por CNPJ): o contrato do Omie liga o cliente, então ele precisa estar cadastrado lá antes
  const geraEmpresas = async () => {
    setOcupado('empresas')
    try {
      const dados = await getLinhasOmie(numeros)
      const p = await prepararEmpresas(dados)
      const itens = await conferirEnvio('empresas', p.hashes)
      const levar = itens.filter((i) => modo === 'todos' || i.situacao !== 'igual')
      if (!levar.length) { toast('Nada novo ou alterado nas empresas desde o último envio.'); return }
      const manter = new Set(levar.map((i) => i.chave))
      const r = montarClientesOmie(p.empresas.filter((e) => manter.has(e.cnpj.replace(/\D/g, ''))))
      const arquivo = `omie-clientes-v1.5.17-${hoje()}.xlsx`
      await baixarClientesOmie(r, arquivo)
      await registra('empresas', arquivo, levar, {})
      setAvisosEmpresas(r.avisos)
      toast(`Planilha de empresas gerada: ${int(r.total)} empresa(s)`)
    } catch (x) { erro(x, 'Não foi possível gerar a planilha de empresas') } finally { setOcupado(null) }
  }
  // depois de importar no Omie: confirma o envio (o conteúdo enviado passa a ser o “já enviado”; o contrato sai de “pendentes de envio”)
  const confirma = async (r: Registro) => {
    setOcupado('confirmar')
    try {
      await confirmarExportacao(r.id)
      setRegistros((x) => x.map((y) => (y.id === r.id ? { ...y, confirmado: true } : y)))
      await invalidarContrato(qc); await qc.invalidateQueries({ queryKey: ['omie'] })
      toast(`Envio confirmado: ${int(r.qtd)} ${r.tipo === 'contratos' ? 'contrato(s)' : 'empresa(s)'} registrado(s) como enviados ao Omie`)
    } catch (x) { erro(x, 'Não foi possível confirmar o envio') } finally { setOcupado(null) }
  }
  const Conf = ({ rotulo, itens }: { rotulo: string; itens: ItemEnvio[] }) => { const r = resumoEnvio(itens); return <p><b>{rotulo}:</b> {int(r.novos)} novo(s) · {int(r.alterados)} alterado(s) · {int(r.iguais)} sem mudança desde o último envio</p> }
  return (
    <Modal open onClose={onClose} size="lg" title="Gerar planilha para o Omie"
      footer={<><Button onClick={onClose}>Fechar</Button><Button onClick={() => setEnvios(true)} title="Registro de tudo o que já foi enviado ao Omie"><History className="size-4" aria-hidden />Registro de envios</Button>
        <Button loading={ocupado === 'conferir'} disabled={!numeros.length} onClick={() => void conferir()} title="Mostra quantos contratos e empresas são novos ou mudaram desde o último envio, sem baixar nada"><ListChecks className="size-4" aria-hidden />Conferir o que mudou</Button>
        <Button loading={ocupado === 'empresas'} disabled={!numeros.length} onClick={() => void geraEmpresas()} title="Empresas destes contratos para cadastrar no Omie antes de importar os contratos"><Users className="size-4" aria-hidden />Planilha de empresas</Button>
        <Button variant="primary" loading={ocupado === 'contratos'} disabled={!numeros.length} onClick={() => void gera()}><Download className="size-4" aria-hidden />Planilha de contratos ({int(numeros.length)})</Button></>}>
      <div className="space-y-4 text-[13px]">
        <p className="text-ink-600">Gera as linhas no <b>mesmo formato do modelo de importação do Omie</b> (contratos v1.5.1 e empresas v1.5.17), com os contratos da <b>lista atual</b>. O valor de cada serviço é o <b>calculado no último mês</b> (kits por valor de kit). Cada planilha gerada fica <b>registrada</b>.</p>
        <div className="space-y-2 rounded-lg border border-ink-100 p-3">
          <p className="font-medium">O que levar na planilha</p>
          <label className="flex items-start gap-2"><input type="radio" name="modo" className="mt-0.5 size-4 accent-brand-600" checked={modo === 'alterados'} onChange={() => setModo('alterados')} /><span><b>Somente novos e alterados</b> desde o último envio confirmado (recomendado). Empresa nova, contrato novo, serviço, valor, vigência, vendedor ou dado cadastral que mudou.</span></label>
          <label className="flex items-start gap-2"><input type="radio" name="modo" className="mt-0.5 size-4 accent-brand-600" checked={modo === 'todos'} onChange={() => setModo('todos')} /><span><b>Todos</b> os contratos da lista, mesmo os já enviados.</span></label>
          <p className="text-[12px] text-ink-500">Só conta como enviado o que você <b>confirmar</b> depois de importar no Omie. O que veio do próprio Omie pode ser marcado como já enviado em “Registro de envios”.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-ink-100 p-3">
          <span className="min-w-0 flex-1 text-ink-600">Categoria, conta corrente, vencimento, tributação, códigos de serviço, alíquotas e envios vêm dos <b>Padrões do Omie</b> (com as exceções de cada contrato e serviço). Se algo obrigatório estiver sem valor, a planilha avisa.</span>
          <Button size="sm" onClick={() => setPadroes(true)}>Padrões do Omie</Button>
        </div>
        <p className="rounded-lg border border-ink-100 bg-brand-25 p-2.5 text-ink-700">O modelo do Omie é protegido: abra o arquivo gerado, copie as linhas a partir da <b>linha 6</b> e cole <b>só os valores</b> no modelo original, na mesma ordem de colunas. Importe primeiro as <b>empresas</b> e depois os <b>contratos</b>.</p>
        {padroes && <PadroesOmieModal onClose={() => setPadroes(false)} />}
        {envios && <EnviosOmieModal onClose={() => setEnvios(false)} />}
        {conferencia && <div className="space-y-1 rounded-lg border border-ink-100 p-3"><Conf rotulo="Contratos" itens={conferencia.contratos} /><Conf rotulo="Empresas" itens={conferencia.empresas} /></div>}
        {avisosEmpresas.length > 0 && <div className="space-y-1 rounded-lg border border-orange-200 bg-orange-50 p-3 text-orange-800"><p className="font-medium">Planilha de empresas (modelo v1.5.17)</p>{avisosEmpresas.map((a, i) => <p key={i}>{a}</p>)}</div>}
        {resumo && (
          <div className="space-y-1.5 rounded-lg border border-ink-100 p-3">
            <div className="flex flex-wrap items-center gap-1.5"><Badge tone="ok">{int(resumo.contratos)} contrato(s)</Badge><Badge tone="brand">{int(resumo.servicos)} serviço(s)</Badge></div>
            {resumo.avisos.map((a, i) => <p key={i} className="text-orange-700">{a}</p>)}
            {!resumo.avisos.length && <p className="text-cyan-800">Nenhum aviso.</p>}
          </div>
        )}
        {registros.map((r) => (
          <div key={r.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-ink-100 p-3">
            <Badge tone={r.confirmado ? 'ok' : 'warn'}>{r.confirmado ? 'enviado' : 'gerado, não confirmado'}</Badge>
            <span>Envio #{r.id}: {int(r.qtd)} {r.tipo === 'contratos' ? 'contrato(s)' : 'empresa(s)'}</span>
            {!r.confirmado && <Button size="sm" className="ml-auto" loading={ocupado === 'confirmar'} onClick={() => void confirma(r)} title="Use depois de importar no Omie"><CheckCheck className="size-3.5" aria-hidden />Importei no Omie: confirmar</Button>}
          </div>))}
      </div>
    </Modal>
  )
}

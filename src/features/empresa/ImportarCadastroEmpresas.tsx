import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Download, FileDown, Upload } from 'lucide-react'
import { cnpjsDasEmpresas, importarCadastroEmpresas, somaCadastro, type ResultadoCadastro } from '@/data/empresas'
import { Badge, Button, Modal, Progress } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { lerPlanilha } from '@/features/importacao/importar'
import { aba, exportarXlsxAbas } from '@/lib/exportXlsx'
import { parseCadastroOmie, type LinhaCadastroOmie } from '@/lib/omieCadastroXlsx'
import { formataDocumento } from '@/lib/omieClientesXlsx'
import { int } from '@/lib/format'

const ROTULO: Record<string, string> = {
  razao_social: 'Razão social', nome_fantasia: 'Nome fantasia', contato: 'Contato', endereco: 'Endereço', numero: 'Número', complemento: 'Complemento', bairro: 'Bairro', cidade: 'Cidade', estado: 'Estado', cep: 'CEP',
  ddd_telefone: 'DDD', telefone: 'Telefone', email: 'E-mail', inscricao_estadual: 'Inscrição estadual', inscricao_municipal: 'Inscrição municipal', contribuinte: 'Contribuinte', tipo_atividade: 'Tipo de atividade',
  parcelas_padrao: 'Parcelas padrão', vendedor_padrao: 'Vendedor padrão', email_nfe_boleto: 'E-mail NF-e/boleto', gerar_boleto: 'Gerar boleto', bloquear_faturamento: 'Bloquear faturamento', tags: 'Tags', dados_bancarios: 'Dados bancários',
}
const LOTE = 150

/** Preenche o cadastro das empresas do ProFin com a exportação “Clientes e Fornecedores” do Omie. Acha pelo CNPJ, só preenche o que está vazio (a menos que se peça para sobrescrever) e não cria empresas novas. */
export function ImportarCadastroEmpresas({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient(); const toast = useToast()
  const arquivo = useRef<HTMLInputElement>(null)
  const [nome, setNome] = useState('')
  const [linhas, setLinhas] = useState<LinhaCadastroOmie[]>([])
  const [naoEncontradas, setNaoEncontradas] = useState(0)
  const [sobrescrever, setSobrescrever] = useState(false)
  const [prog, setProg] = useState<{ pct: number; etapa: string } | null>(null)
  const [res, setRes] = useState<ResultadoCadastro | null>(null)
  const [erro, setErro] = useState('')

  const roda = async (ls: LinhaCadastroOmie[], aplicar: boolean, sob: boolean) => {
    const rs: ResultadoCadastro[] = []
    for (let i = 0; i < ls.length; i += LOTE) {
      setProg({ pct: 10 + Math.round((i / ls.length) * 88), etapa: `${aplicar ? 'Preenchendo' : 'Conferindo'} (${int(Math.min(i + LOTE, ls.length))} de ${int(ls.length)})` })
      rs.push(await importarCadastroEmpresas(ls.slice(i, i + LOTE), sob, aplicar))
    }
    return somaCadastro(rs)
  }
  const escolher = async (f: File) => {
    setErro(''); setRes(null); setNome(f.name); setProg({ pct: 5, etapa: 'Lendo o arquivo' })
    try {
      const p = parseCadastroOmie(await lerPlanilha(f))
      if (p.erro) { setErro(p.erro); setLinhas([]); return }
      const proprios = new Set(await cnpjsDasEmpresas())
      const doProfin = p.linhas.filter((l) => proprios.has(l.cnpj))
      const noArquivo = new Set(p.linhas.map((l) => l.cnpj))
      setNaoEncontradas([...proprios].filter((c) => !noArquivo.has(c)).length)
      if (!doProfin.length) { setErro('Nenhuma empresa do ProFin foi encontrada no arquivo (o CNPJ precisa ser o mesmo).'); setLinhas([]); return }
      setLinhas(doProfin)
      setRes(await roda(doProfin, false, sobrescrever))
    } catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível ler o arquivo.') } finally { setProg(null); if (arquivo.current) arquivo.current.value = '' }
  }
  const alternar = async (v: boolean) => {
    setSobrescrever(v)
    if (!linhas.length) return
    setErro(''); setProg({ pct: 5, etapa: 'Conferindo' })
    try { setRes(await roda(linhas, false, v)) } catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível conferir.') } finally { setProg(null) }
  }
  const preencher = async () => {
    setErro(''); setProg({ pct: 5, etapa: 'Preenchendo o cadastro' })
    try {
      const r = await roda(linhas, true, sobrescrever)
      setRes(r)
      await qc.invalidateQueries({ queryKey: ['empresa'] }); await qc.invalidateQueries({ queryKey: ['contratos'] })
      toast(`Cadastro preenchido: ${int(r.empresas_a_atualizar)} empresa(s), ${int(r.campos_preenchidos)} campo(s)${r.recusados.length ? `; ${int(r.recusados.length)} campo(s) recusado(s)` : ''}`)
    } catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível preencher.') } finally { setProg(null) }
  }
  const baixarRecusados = async () => {
    if (!res) return
    await exportarXlsxAbas('cadastro-empresas-recusados', [aba('Campos recusados', res.recusados, [
      { titulo: 'CNPJ', valor: (x) => formataDocumento(x.cnpj), largura: 20 }, { titulo: 'Empresa', valor: (x) => x.empresa, largura: 44 }, { titulo: 'Campo', valor: (x) => ROTULO[x.campo] ?? x.campo },
      { titulo: 'Valor do Omie', valor: (x) => (typeof x.valor === 'string' ? x.valor : JSON.stringify(x.valor)), largura: 50 }, { titulo: 'Motivo', valor: (x) => x.motivo, largura: 60 }])])
  }
  const campos = res ? Object.entries(res.por_campo).sort((a, b) => b[1] - a[1]) : []
  return (
    <Modal open onClose={onClose} size="lg" title="Preencher o cadastro das empresas com o Omie"
      footer={<><Button onClick={onClose}>Fechar</Button>{res && res.recusados.length > 0 && <Button onClick={() => void baixarRecusados()}><FileDown className="size-4" aria-hidden />Baixar campos recusados</Button>}
        {res && !res.aplicado && <Button variant="primary" loading={!!prog} disabled={!res.empresas_a_atualizar} onClick={() => void preencher()}><Download className="size-4" aria-hidden />Preencher {int(res.empresas_a_atualizar)} empresa(s)</Button>}</>}>
      <div className="space-y-4 text-[13px]">
        <p className="text-ink-600">Use a exportação <b>“Clientes e Fornecedores”</b> do Omie (Serviços e NFS-e › Clientes). As empresas são achadas pelo <b>CNPJ</b>: endereço, telefone, e-mails, inscrições, atividade e dados de cobrança entram no cadastro. Por padrão só é preenchido o que está <b>vazio</b>; empresas que não existem no ProFin não são criadas.</p>
        <div className="flex flex-wrap items-center gap-3">
          <input ref={arquivo} type="file" accept=".xlsx,.xls" className="sr-only" aria-label="Exportação de clientes do Omie" onChange={(ev) => { const f = ev.target.files?.[0]; if (f) void escolher(f) }} />
          <Button loading={!!prog} onClick={() => arquivo.current?.click()}><Upload className="size-4" aria-hidden />{nome ? 'Escolher outro arquivo' : 'Escolher o arquivo'}</Button>
          {nome && <span className="text-ink-500">{nome}</span>}
          <label className="flex items-center gap-1.5"><input type="checkbox" className="size-4 accent-brand-600" checked={sobrescrever} disabled={!!prog || !!res?.aplicado} onChange={(e) => void alternar(e.target.checked)} />Sobrescrever também o que já está preenchido</label>
        </div>
        {prog && <div><div className="mb-1 text-ink-600">{prog.etapa}</div><Progress value={prog.pct} target={100} /></div>}
        {erro && <p className="rounded-lg border border-danger-200 bg-danger-50 p-2.5 text-danger-700" role="alert">{erro}</p>}
        {res && (
          <div className="space-y-3 rounded-lg border border-ink-100 p-3">
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge tone={res.aplicado ? 'ok' : 'brand'}>{res.aplicado ? 'Preenchido' : 'Conferência: nada foi gravado'}</Badge>
              <Badge tone="neutral">{int(res.empresas_encontradas)} empresa(s) do ProFin no arquivo</Badge>
              {naoEncontradas > 0 && <Badge tone="warn" title="Empresas do ProFin cujo CNPJ não está no arquivo do Omie">{int(naoEncontradas)} do ProFin fora do arquivo</Badge>}
            </div>
            <ul className="grid gap-1 sm:grid-cols-2">
              <li><b>{int(res.empresas_a_atualizar)}</b> empresa(s) {res.aplicado ? 'atualizadas' : 'a atualizar'} · <b>{int(res.campos_preenchidos)}</b> campo(s) {res.aplicado ? 'preenchidos' : 'a preencher'}</li>
              <li>{int(res.ja_preenchidas)} empresa(s) já estão preenchidas (nada a mudar)</li>
              {res.recusados.length > 0 && <li className="text-orange-800"><b>{int(res.recusados.length)}</b> campo(s) recusado(s) (estado, e-mail ou tamanho fora do padrão do Omie): ficam de fora e saem na planilha</li>}
            </ul>
            {campos.length > 0 && <p className="text-ink-600"><b>Por campo:</b> {campos.map(([k, n]) => `${ROTULO[k] ?? k} ${int(n)}`).join(' · ')}</p>}
            {res.aplicado && <p className="text-cyan-800">Abra a ficha de um contrato e veja o quadro <b>Empresa</b> na aba Resumo.</p>}
          </div>
        )}
      </div>
    </Modal>
  )
}

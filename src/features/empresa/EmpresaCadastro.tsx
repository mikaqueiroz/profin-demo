import { useMemo, useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Badge, Button, Field, Input, Modal, Select, Spinner } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { faltaParaOmie, salvarEmpresa, useEmpresa, type Empresa } from '@/data/empresas'
import { BANCOS_OMIE, TIPOS_ATIVIDADE_OMIE } from '@/lib/omieClientesModelo'
import { formataDocumento } from '@/lib/omieClientesXlsx'

export const UFS = ['AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA', 'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO']
type Tipo = 'texto' | 'uf' | 'sn' | 'atividade' | 'banco' | 'numero' | 'longo'
interface Campo { k: string; rotulo: string; tipo?: Tipo; max?: number; largura?: string; dica?: string; obrigatorio?: boolean }
// Os campos seguem o modelo de clientes do Omie (v1.5.17); max = tamanho máximo do Omie
const GRUPOS: Array<{ titulo: string; campos: Campo[] }> = [
  { titulo: 'Identificação', campos: [
    { k: 'razao_social', rotulo: 'Razão social / nome completo', max: 60, largura: 'sm:col-span-2', obrigatorio: true }, { k: 'nome_fantasia', rotulo: 'Nome fantasia', max: 100 },
    { k: 'contato', rotulo: 'Contato', max: 100, largura: 'sm:col-span-2' }, { k: 'tags', rotulo: 'Tags (separadas por vírgula)', max: 200 },
  ] },
  { titulo: 'Endereço', campos: [
    { k: 'cep', rotulo: 'CEP', max: 9, obrigatorio: true }, { k: 'endereco', rotulo: 'Endereço', max: 60, largura: 'sm:col-span-2', obrigatorio: true },
    { k: 'numero', rotulo: 'Número', max: 10, obrigatorio: true }, { k: 'complemento', rotulo: 'Complemento', max: 60 }, { k: 'bairro', rotulo: 'Bairro', max: 60, obrigatorio: true },
    { k: 'cidade', rotulo: 'Cidade', max: 40, obrigatorio: true }, { k: 'estado', rotulo: 'Estado', tipo: 'uf', obrigatorio: true }, { k: 'pais', rotulo: 'País', max: 30, dica: 'Vazio = Brasil' },
  ] },
  { titulo: 'Contatos', campos: [
    { k: 'email', rotulo: 'E-mail(s) (separe por ;)', max: 500, largura: 'sm:col-span-2', obrigatorio: true }, { k: 'website', rotulo: 'Site', max: 100 },
    { k: 'ddd_telefone', rotulo: 'DDD', max: 5 }, { k: 'telefone', rotulo: 'Telefone', max: 15 }, { k: 'ddd_telefone2', rotulo: 'DDD 2', max: 5 }, { k: 'telefone2', rotulo: 'Telefone 2', max: 15 },
  ] },
  { titulo: 'Fiscais', campos: [
    { k: 'inscricao_estadual', rotulo: 'Inscrição estadual', max: 20 }, { k: 'inscricao_municipal', rotulo: 'Inscrição municipal', max: 20 }, { k: 'inscricao_suframa', rotulo: 'Inscrição SUFRAMA', max: 20 },
    { k: 'tipo_atividade', rotulo: 'Tipo de atividade', tipo: 'atividade' }, { k: 'cnae', rotulo: 'CNAE principal', max: 9, dica: '7 dígitos' },
    { k: 'optante_simples', rotulo: 'Optante do Simples Nacional', tipo: 'sn' }, { k: 'produtor_rural', rotulo: 'Produtor rural', tipo: 'sn' }, { k: 'contribuinte', rotulo: 'Contribuinte', tipo: 'sn' },
  ] },
  { titulo: 'Cobrança e vendas no Omie', campos: [
    { k: 'email_nfe_boleto', rotulo: 'E-mail para NF-e e boleto', max: 200, largura: 'sm:col-span-2' }, { k: 'gerar_boleto', rotulo: 'Gerar boleto ao emitir a NF-e', tipo: 'sn' },
    { k: 'parcelas_padrao', rotulo: 'Parcelas padrão das vendas', tipo: 'numero' }, { k: 'vendedor_padrao', rotulo: 'Vendedor padrão', max: 70 }, { k: 'limite_credito', rotulo: 'Limite de crédito (R$)', tipo: 'numero' },
    { k: 'bloquear_faturamento', rotulo: 'Bloquear faturamento', tipo: 'sn' }, { k: 'chave_pix', rotulo: 'Chave Pix', max: 60 }, { k: 'transportadora', rotulo: 'Transportadora', max: 100 },
    { k: 'observacao', rotulo: 'Observação', largura: 'sm:col-span-3', tipo: 'longo' },
  ] },
  { titulo: 'Dados bancários (só se for pagar o cliente)', campos: [
    { k: 'b_banco', rotulo: 'Banco', tipo: 'banco', largura: 'sm:col-span-2' }, { k: 'b_agencia', rotulo: 'Agência', max: 8 }, { k: 'b_conta', rotulo: 'Conta corrente', max: 12 },
  ] },
  { titulo: 'Endereço de entrega (só se for diferente do da empresa)', campos: [
    { k: 'e_cnpj', rotulo: 'CNPJ/CPF do recebedor' }, { k: 'e_nome', rotulo: 'Nome / razão social', max: 60, largura: 'sm:col-span-2' }, { k: 'e_cep', rotulo: 'CEP' }, { k: 'e_endereco', rotulo: 'Endereço', max: 60, largura: 'sm:col-span-2' },
    { k: 'e_numero', rotulo: 'Número', max: 10 }, { k: 'e_complemento', rotulo: 'Complemento', max: 60 }, { k: 'e_bairro', rotulo: 'Bairro', max: 60 }, { k: 'e_cidade', rotulo: 'Cidade', max: 40 }, { k: 'e_estado', rotulo: 'Estado', tipo: 'uf' },
  ] },
]
const CAMPOS = GRUPOS.flatMap((g) => g.campos)
const B = ['banco', 'agencia', 'conta']; const E = ['cnpj', 'nome', 'cep', 'endereco', 'numero', 'complemento', 'bairro', 'cidade', 'estado']

const valorInicial = (c: Empresa, k: string): string => {
  if (k.startsWith('b_')) return String((c.dados_bancarios as Record<string, unknown> | null)?.[k.slice(2)] ?? '')
  if (k.startsWith('e_')) return String((c.endereco_entrega as Record<string, unknown> | null)?.[k.slice(2)] ?? '')
  const v = (c as unknown as Record<string, unknown>)[k]
  if (typeof v === 'boolean') return v ? 'sim' : 'nao'
  return v == null ? '' : String(v)
}
const paraBanco = (v: string, tipo?: Tipo): unknown => {
  if (v === '') return null
  if (tipo === 'sn') return v === 'sim'
  if (tipo === 'numero') { const n = Number(v.replace(/\./g, '').replace(',', '.')); return Number.isFinite(n) ? n : v }
  return v
}

/** Cadastro da empresa no layout do Omie (modelo de clientes v1.5.17): o que o Omie exige para importar o cliente e os dados fiscais e de cobrança. */
export function EmpresaCadastro({ cnpj, onClose }: { cnpj: string; onClose: () => void }) {
  const q = useEmpresa(cnpj)
  return (
    <Modal open onClose={onClose} size="xl" title={`Cadastro da empresa · ${formataDocumento(cnpj)}`}>
      {q.isLoading || !q.data ? <Spinner /> : <Formulario empresa={q.data} cnpj={cnpj} onClose={onClose} />}
    </Modal>
  )
}

function Formulario({ empresa, cnpj, onClose }: { empresa: Empresa; cnpj: string; onClose: () => void }) {
  const qc = useQueryClient(); const toast = useToast()
  const inicial = useMemo(() => Object.fromEntries(CAMPOS.map((c) => [c.k, valorInicial(empresa, c.k)])), [empresa])
  const [v, setV] = useState<Record<string, string>>(inicial)
  const set = (k: string, x: string) => setV((o) => ({ ...o, [k]: x }))
  const alterados = CAMPOS.filter((c) => v[c.k] !== inicial[c.k])
  const falta = faltaParaOmie({ ...empresa, endereco: v.endereco, numero: v.numero, bairro: v.bairro, cidade: v.cidade, estado: v.estado || null, cep: v.cep || null, email: v.email })
  const salva = useMutation({
    mutationFn: () => {
      const p: Record<string, unknown> = {}
      for (const c of alterados) {
        if (c.k.startsWith('b_') || c.k.startsWith('e_')) continue
        p[c.k] = paraBanco(v[c.k], c.tipo)
      }
      if (B.some((x) => v[`b_${x}`] !== inicial[`b_${x}`])) { const o = Object.fromEntries(B.filter((x) => v[`b_${x}`]).map((x) => [x, v[`b_${x}`]])); p.dados_bancarios = Object.keys(o).length ? { ...(empresa.dados_bancarios ?? {}), ...o } : null }
      if (E.some((x) => v[`e_${x}`] !== inicial[`e_${x}`])) { const o = Object.fromEntries(E.filter((x) => v[`e_${x}`]).map((x) => [x, v[`e_${x}`]])); p.endereco_entrega = Object.keys(o).length ? o : null }
      return salvarEmpresa(cnpj, p)
    },
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ['empresa'] }); await qc.invalidateQueries({ queryKey: ['contratos'] }); toast('Cadastro da empresa salvo'); onClose() },
    onError: (e) => toast(e instanceof Error ? e.message : 'Não foi possível salvar', 'error'),
  })
  return (
    <div className="space-y-4 text-[13px]">
      <div className="flex flex-wrap items-center gap-2">
        {falta.length ? <Badge tone="warn" title="Campos que o Omie exige para cadastrar o cliente (NFS-e)">Falta para o Omie: {falta.join(', ')}</Badge> : <Badge tone="ok">Completo para o Omie</Badge>}
        <span className="text-ink-500">Os campos seguem o modelo de clientes do Omie (v1.5.17); * = exigido para importar.</span>
      </div>
      {GRUPOS.map((g) => (
        <section key={g.titulo}>
          <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-ink-500">{g.titulo}</h3>
          <div className="grid gap-3 sm:grid-cols-3">
            {g.campos.map((c) => (
              <Field key={c.k} label={`${c.rotulo}${c.obrigatorio ? ' *' : ''}`} hint={c.dica} className={c.largura}>
                {c.tipo === 'uf' ? <Select value={v[c.k]} onChange={(e) => set(c.k, e.target.value)}><option value="">—</option>{UFS.map((u) => <option key={u}>{u}</option>)}</Select>
                  : c.tipo === 'sn' ? <Select value={v[c.k]} onChange={(e) => set(c.k, e.target.value)}><option value="">—</option><option value="sim">Sim</option><option value="nao">Não</option></Select>
                  : c.tipo === 'atividade' ? <Select value={v[c.k]} onChange={(e) => set(c.k, e.target.value)}><option value="">—</option>{TIPOS_ATIVIDADE_OMIE.map((t) => <option key={t} value={t.slice(0, 1)}>{t}</option>)}</Select>
                  : c.tipo === 'banco' ? <Select value={v[c.k]} onChange={(e) => set(c.k, e.target.value)}><option value="">—</option>{v[c.k] && !BANCOS_OMIE.includes(v[c.k]) && <option>{v[c.k]}</option>}{BANCOS_OMIE.map((b) => <option key={b}>{b}</option>)}</Select>
                  : <Input value={v[c.k]} maxLength={c.max} inputMode={c.tipo === 'numero' ? 'decimal' : undefined} onChange={(e) => set(c.k, e.target.value)} />}
              </Field>
            ))}
          </div>
        </section>
      ))}
      <div className="flex items-center justify-end gap-2 border-t border-ink-100 pt-3">
        <span className="mr-auto text-ink-500">{alterados.length ? `${alterados.length} campo(s) alterado(s)` : 'Nada alterado'}</span>
        <Button onClick={onClose}>Cancelar</Button>
        <Button variant="primary" loading={salva.isPending} disabled={!alterados.length} onClick={() => salva.mutate()}>Salvar cadastro</Button>
      </div>
    </div>
  )
}

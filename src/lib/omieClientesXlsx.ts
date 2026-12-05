// Planilha de importação de clientes e fornecedores do Omie (modelo Omie_Clientes_Fornecedores v1.5.17), gerada a partir do cadastro das empresas do ProFin.
// O arquivo segue a MESMA ordem de colunas do modelo (61 colunas, a partir da B): linhas 1–3 em branco, dicas na linha 4, títulos na linha 5 e dados da linha 6 em diante.
import { COLUNAS_CLIENTES_OMIE, ESTADOS_OMIE, TIPOS_ATIVIDADE_OMIE } from './omieClientesModelo'

export { COLUNAS_CLIENTES_OMIE }

export interface EnderecoEntrega { cnpj?: string; nome?: string; inscricao_estadual?: string; endereco?: string; numero?: string; bairro?: string; complemento?: string; estado?: string; cidade?: string; cep?: string; telefone?: string }
export interface DadosBancarios { banco?: string; agencia?: string; conta?: string; titular_cnpj?: string; titular_nome?: string; transferencia_padrao?: boolean }
/** A empresa como o ProFin guarda (tabela clientes). */
export interface ClienteOmie {
  cnpj: string; razao_social: string | null; nome_fantasia: string | null
  contato?: string | null; endereco?: string | null; numero?: string | null; bairro?: string | null; complemento?: string | null; estado?: string | null; cidade?: string | null; pais?: string | null; cep?: string | null
  ddd_telefone?: string | null; telefone?: string | null; ddd_telefone2?: string | null; telefone2?: string | null; ddd_fax?: string | null; fax?: string | null
  email?: string | null; website?: string | null; inscricao_estadual?: string | null; inscricao_municipal?: string | null; inscricao_suframa?: string | null
  tipo_atividade?: string | null; cnae?: string | null; optante_simples?: boolean | null; produtor_rural?: boolean | null; contribuinte?: boolean | null
  tags?: string | null; observacao?: string | null; observacoes_detalhadas?: string | null; parcelas_padrao?: number | null; vendedor_padrao?: string | null; email_nfe_boleto?: string | null; gerar_boleto?: boolean | null
  limite_credito?: number | null; bloquear_faturamento?: boolean | null; transportadora?: string | null; chave_pix?: string | null
  dados_bancarios?: DadosBancarios | null; endereco_entrega?: EnderecoEntrega | null
}

export const formataDocumento = (c: string): string => {
  const d = (c ?? '').replace(/\D/g, '')
  return d.length === 14 ? d.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5') : d.length === 11 ? d.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4') : c
}
export const formataCep = (c: string | null | undefined): string => { const d = (c ?? '').replace(/\D/g, ''); return d.length === 8 ? `${d.slice(0, 5)}-${d.slice(5)}` : (c ?? '') }
/** “SC” → “SC - Santa Catarina” (o texto que a lista do Omie aceita). */
export const estadoOmie = (uf: string | null | undefined): string => (uf ? ESTADOS_OMIE.find((e) => e.startsWith(`${uf.toUpperCase()} -`)) ?? uf : '')
export const atividadeOmie = (cod: string | null | undefined): string => (cod ? TIPOS_ATIVIDADE_OMIE.find((t) => t.startsWith(`${cod} -`)) ?? '' : '')
const simNao = (v: boolean | null | undefined): string => (v == null ? '' : v ? 'Sim' : 'Não')
const t = (v: string | number | null | undefined): string => (v == null ? '' : String(v))

/** Valores de uma empresa, na ordem exata das 61 colunas do modelo. */
export function linhaClienteOmie(c: ClienteOmie): string[] {
  const doc = (c.cnpj ?? '').replace(/\D/g, ''); const b = c.dados_bancarios ?? {}; const e = c.endereco_entrega ?? {}
  return [
    doc, c.razao_social?.trim() || c.nome_fantasia?.trim() || '', formataDocumento(doc), c.nome_fantasia?.trim() ?? '', 'Sim', 'Não', 'Não', 'Não',                 // B–I
    t(c.contato), t(c.endereco), t(c.numero), t(c.bairro), t(c.complemento), estadoOmie(c.estado), t(c.cidade), c.pais?.trim() || 'Brasil', formataCep(c.cep),         // J–R
    t(c.ddd_telefone), t(c.telefone), t(c.ddd_telefone2), t(c.telefone2), t(c.ddd_fax), t(c.fax), t(c.email), t(c.website),                                       // S–Z
    t(b.banco), t(b.agencia), t(b.conta), b.titular_cnpj ? formataDocumento(b.titular_cnpj) : '', t(b.titular_nome), simNao(b.transferencia_padrao),             // AA–AF
    t(c.inscricao_estadual), t(c.inscricao_municipal), t(c.inscricao_suframa),                                                                                    // AG–AI
    atividadeOmie(c.tipo_atividade), t(c.cnae), simNao(c.optante_simples), simNao(c.produtor_rural), simNao(c.contribuinte),                                       // AJ–AN
    t(c.tags), t(c.observacao), t(c.observacoes_detalhadas), t(c.parcelas_padrao), t(c.vendedor_padrao), t(c.email_nfe_boleto), simNao(c.gerar_boleto),           // AO–AU
    e.cnpj ? formataDocumento(e.cnpj) : '', t(e.nome), t(e.inscricao_estadual), t(e.endereco), t(e.numero), t(e.bairro), t(e.complemento), estadoOmie(e.estado), t(e.cidade), formataCep(e.cep), t(e.telefone), // AV–BF
    c.limite_credito == null ? '' : String(c.limite_credito).replace('.', ','), simNao(c.bloquear_faturamento), t(c.transportadora), t(c.chave_pix),             // BG–BJ
  ]
}

export interface ResultadoClientesOmie { cabecalho: string[]; linhas: string[][]; /** o CNPJ (só dígitos) de cada linha */ chaves: string[]; total: number; avisos: string[]; semEndereco: number }

/** Um cliente por CNPJ, em ordem de razão social. Avisa o que o Omie exige e a empresa ainda não tem. */
export function montarClientesOmie(linhas: ClienteOmie[]): ResultadoClientesOmie {
  const porCnpj = new Map<string, ClienteOmie>()
  for (const l of linhas) { const k = (l.cnpj ?? '').replace(/\D/g, ''); if (k && !porCnpj.has(k)) porCnpj.set(k, l) }
  const nome = (c: ClienteOmie) => c.razao_social?.trim() || c.nome_fantasia?.trim() || ''
  const empresas = [...porCnpj.values()].sort((a, b) => nome(a).localeCompare(nome(b), 'pt-BR'))
  const falta = (c: ClienteOmie) => [!c.endereco?.trim() && 'endereço', !c.numero?.trim() && 'número', !c.bairro?.trim() && 'bairro', !c.cidade?.trim() && 'cidade', !c.estado && 'estado', !c.cep && 'CEP', !c.email?.trim() && 'e-mail'].filter(Boolean)
  const semEndereco = empresas.filter((c) => falta(c).length > 0).length
  const avisos: string[] = []
  if (semEndereco) avisos.push(`${semEndereco} empresa(s) sem endereço, e-mail ou CEP completos (exigidos pelo Omie para NFS-e): complete o cadastro da empresa antes de importar.`)
  const longas = empresas.filter((c) => (c.razao_social?.length ?? 0) > 60).length
  if (longas) avisos.push(`${longas} razão(ões) social(is) com mais de 60 caracteres (limite do Omie): reduza no cadastro.`)
  return { cabecalho: COLUNAS_CLIENTES_OMIE.map((c) => c.titulo), linhas: empresas.map(linhaClienteOmie), chaves: empresas.map((c) => (c.cnpj ?? '').replace(/\D/g, '')), total: empresas.length, avisos, semEndereco }
}

/** Baixa o arquivo no mesmo formato do modelo: linhas 1–3 em branco, dicas na linha 4, títulos na linha 5, dados a partir da linha 6 (coluna A vazia). */
export async function baixarClientesOmie(r: { cabecalho: string[]; linhas: string[][] }, nome: string) {
  const XLSX = await import('xlsx')
  const aoa: string[][] = [[''], [''], [''], ['', ...COLUNAS_CLIENTES_OMIE.map((c) => c.dica)], ['', ...r.cabecalho], ...r.linhas.map((l) => ['', ...l])]
  const ws = XLSX.utils.aoa_to_sheet(aoa)
  ws['!cols'] = [{ wch: 2 }, ...r.cabecalho.map((c) => ({ wch: Math.min(40, Math.max(14, c.length)) }))]
  const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'Omie_Clientes_Fornecedores')
  XLSX.writeFile(wb, nome)
}

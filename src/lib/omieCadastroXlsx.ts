// Exportação “Clientes e Fornecedores” do Omie (relatório “Serviços e NFS-e › Clientes”): lê o cadastro e devolve, por CNPJ, os campos já no formato do cadastro da empresa do ProFin.
// O banco (clientes_omie_importar) só preenche o que está vazio e recusa o que o Omie não aceitaria (estado inválido, e-mail, tamanho).
import { normalizar, paraDocumento, type Matriz } from './omie'
import { TIPOS_ATIVIDADE_OMIE } from './omieClientesModelo'

export interface LinhaCadastroOmie { cnpj: string; situacao: string | null; tags: string | null; campos: Record<string, unknown> }
export interface ResultadoCadastroOmie { linhas: LinhaCadastroOmie[]; total: number; clientes: number; duplicados: number; erro?: string }

const texto = (v: unknown): string | null => { if (v == null) return null; const s = String(v).trim(); return s && s !== 'undefined' ? s : null }
const simNao = (v: unknown): boolean | null => { const s = normalizar(v); return s === 'sim' ? true : s === 'nao' ? false : null }
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

/** “(48) 3333-4444” → DDD e número. */
export function separaTelefone(v: string | null): { ddd: string | null; numero: string | null } {
  if (!v) return { ddd: null, numero: null }
  const primeiro = v.split(/[;/]|\s{3,}/)[0].trim()
  const m = primeiro.match(/^\(?\s*(\d{2,3})\s*\)?[\s-]*([\d][\d\s.-]{6,})$/)
  if (m) return { ddd: m[1], numero: m[2].replace(/\s+/g, ' ').trim() }
  return { ddd: null, numero: primeiro.slice(0, 15) || null }
}

/** “RUA DAS FLORES, 120 - SALA 2” → endereço, número e complemento (a vírgula antes do primeiro número separa). */
export function separaEndereco(v: string | null): { endereco: string | null; numero: string | null; complemento: string | null } {
  if (!v) return { endereco: null, numero: null, complemento: null }
  const m = v.match(/^(.*?),\s*(\d+[A-Za-z]?|S\/N|SN|s\/n)\b\s*(?:[-,]\s*(.+))?$/)
  if (m) return { endereco: m[1].trim(), numero: m[2].toUpperCase(), complemento: m[3]?.trim() || null }
  return { endereco: v.trim(), numero: null, complemento: null }
}

/** Lista de e-mails do Omie (separada por vírgula) → o formato do ProFin (ponto e vírgula), só com os válidos e até o limite de caracteres. */
export function ajustaEmails(v: string | null, max: number): string | null {
  if (!v) return null
  const ok: string[] = []
  for (const e of v.split(/[;,\s]+/).map((x) => x.trim()).filter(Boolean)) if (EMAIL.test(e) && !ok.includes(e) && [...ok, e].join(';').length <= max) ok.push(e)
  return ok.length ? ok.join(';') : null
}

const atividade = (v: string | null): string | null => {
  if (!v) return null
  const n = normalizar(v); const t = TIPOS_ATIVIDADE_OMIE.find((x) => normalizar(x.replace(/^\d+\s*-\s*/, '')) === n)
  return t ? t.slice(0, 1) : null
}

const COLS: Array<[string, (h: string) => boolean]> = [
  ['situacao', (h) => h === 'situacao'], ['tags', (h) => h === 'tags'], ['cnpj', (h) => h.startsWith('cnpj')], ['razao', (h) => h.startsWith('razao social')], ['fantasia', (h) => h.startsWith('nome fantasia')],
  ['telefone', (h) => h === 'telefone'], ['contato', (h) => h === 'contato'], ['email', (h) => h === 'e mail'], ['cidade', (h) => h === 'cidade'], ['estado', (h) => h === 'estado'], ['endereco', (h) => h === 'endereco'],
  ['bairro', (h) => h === 'bairro'], ['cep', (h) => h === 'cep'], ['banco', (h) => h === 'banco'], ['agencia', (h) => h === 'agencia'], ['conta', (h) => h.startsWith('conta corrente')],
  ['ie', (h) => h.startsWith('inscricao estadual')], ['contribuinte', (h) => h.startsWith('contribuinte')], ['im', (h) => h.startsWith('inscricao municipal')], ['atividade', (h) => h.startsWith('tipo de atividade')],
  ['parcelas', (h) => h.startsWith('numero de parcelas')], ['vendedor', (h) => h.startsWith('vendedor')], ['emailnfe', (h) => h.startsWith('e mail para nf')], ['boleto', (h) => h.startsWith('boleto ao emitir')], ['bloqueado', (h) => h.startsWith('faturamento bloqueado')],
]

export function parseCadastroOmie(rows: Matriz): ResultadoCadastroOmie {
  const vazio: ResultadoCadastroOmie = { linhas: [], total: 0, clientes: 0, duplicados: 0 }
  const h0 = rows.findIndex((r, i) => i < 15 && (r ?? []).some((c) => normalizar(c).startsWith('cnpj')) && (r ?? []).some((c) => normalizar(c).startsWith('razao social')))
  if (h0 < 0) return { ...vazio, erro: 'Cabeçalho não encontrado: esperadas as colunas CNPJ / CPF e Razão Social. Use a exportação “Clientes e Fornecedores” do Omie (Serviços e NFS-e › Clientes).' }
  const cab = (rows[h0] ?? []).map(normalizar)
  const idx: Record<string, number> = {}
  for (const [k, f] of COLS) { const i = cab.findIndex(f); if (i >= 0) idx[k] = i }
  const get = (r: unknown[], k: string) => (idx[k] != null ? r[idx[k]] : null)
  const porCnpj = new Map<string, { linha: LinhaCadastroOmie; pontos: number }>()
  let total = 0; let duplicados = 0
  for (const r of rows.slice(h0 + 1)) {
    if (!r) continue
    const cnpj = paraDocumento(get(r, 'cnpj') as never)
    if (!cnpj) continue
    total++
    const fone = separaTelefone(texto(get(r, 'telefone'))); const end = separaEndereco(texto(get(r, 'endereco')))
    const cidade = texto(get(r, 'cidade'))?.replace(/\s*\([A-Za-z]{2}\)\s*$/, '') ?? null
    const estado = texto(get(r, 'estado'))?.toUpperCase().slice(0, 2) ?? null
    const cep = texto(get(r, 'cep'))?.replace(/\D/g, '') ?? null
    const tags = (texto(get(r, 'tags')) ?? '').split(/[,;]/).map((t) => t.trim()).filter((t) => t && !/^(cliente|fornecedor|transportadora|funcion[aá]rio)$/i.test(t)).join(',') || null
    const banco = texto(get(r, 'banco')); const agencia = texto(get(r, 'agencia')); const conta = texto(get(r, 'conta'))
    const parcelas = Number(texto(get(r, 'parcelas')))
    const campos: Record<string, unknown> = {
      razao_social: texto(get(r, 'razao')), nome_fantasia: texto(get(r, 'fantasia')), contato: texto(get(r, 'contato')),
      endereco: end.endereco, numero: end.numero, complemento: end.complemento, bairro: texto(get(r, 'bairro')), cidade, estado: estado && /^[A-Z]{2}$/.test(estado) ? estado : null, cep: cep && cep.length === 8 ? cep : null,
      ddd_telefone: fone.ddd, telefone: fone.numero, email: ajustaEmails(texto(get(r, 'email')), 500),
      inscricao_estadual: texto(get(r, 'ie')), inscricao_municipal: texto(get(r, 'im')), contribuinte: simNao(get(r, 'contribuinte')), tipo_atividade: atividade(texto(get(r, 'atividade'))),
      parcelas_padrao: Number.isInteger(parcelas) && parcelas > 0 ? parcelas : null, vendedor_padrao: texto(get(r, 'vendedor')), email_nfe_boleto: ajustaEmails(texto(get(r, 'emailnfe')), 200),
      gerar_boleto: simNao(get(r, 'boleto')), bloquear_faturamento: simNao(get(r, 'bloqueado')), tags,
      dados_bancarios: banco || agencia || conta ? { ...(banco ? { banco } : {}), ...(agencia ? { agencia } : {}), ...(conta ? { conta } : {}) } : null,
    }
    for (const k of Object.keys(campos)) if (campos[k] == null) delete campos[k]
    const situacao = texto(get(r, 'situacao')); const t = texto(get(r, 'tags'))
    const linha: LinhaCadastroOmie = { cnpj, situacao, tags: t, campos }
    // o mesmo CNPJ em mais de uma linha: fica a ativa, de cliente e com mais campos
    const pontos = (normalizar(situacao) === 'ativo' ? 1000 : 0) + (/cliente/i.test(t ?? '') ? 500 : 0) + Object.keys(campos).length
    const atual = porCnpj.get(cnpj)
    if (atual) { duplicados++; if (pontos > atual.pontos) porCnpj.set(cnpj, { linha, pontos }) } else porCnpj.set(cnpj, { linha, pontos })
  }
  const linhas = [...porCnpj.values()].map((x) => x.linha)
  return { linhas, total, clientes: linhas.filter((l) => /cliente/i.test(l.tags ?? '')).length, duplicados }
}

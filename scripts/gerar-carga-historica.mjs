// Gera supabase/historico/22_carga_historica_planilha.sql a partir da planilha "Fechamento Financeiro - Contas a Receber":
//   • abas "BASE DE INADIMPLENCIA <mês>"  → fechamento_inadimplentes (origem "planilha")
//   • aba "CANCELAMENTOS DE NOTA FISCAL"  → nf_cancelamentos (origem "planilha")
//   • linhas "Saldo de Contratos" da aba "Fechamento Mensal" → fechamento_contratos (origem "planilha")
// Uso: node scripts/gerar-carga-historica.mjs "caminho/da/planilha.xlsx"
// O arquivo gerado tem dados reais de clientes: fica em supabase/historico (fora das migrations e do site de demonstração).
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import XLSX from 'xlsx'

const arquivo = process.argv[2]
if (!arquivo) { console.error('Informe o caminho da planilha.'); process.exit(1) }
const wb = XLSX.read(readFileSync(arquivo), { cellDates: true })
const norm = (v) => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
const iso = (d) => (d instanceof Date ? new Date(d.getTime() + 12 * 3600e3).toISOString().slice(0, 10) : null)
const q = (v) => (v == null || v === '' ? 'null' : `'${String(v).replace(/'/g, "''")}'`)
const n = (v) => (typeof v === 'number' && Number.isFinite(v) ? String(Math.round(v * 100) / 100) : 'null')
const i0 = (v) => (typeof v === 'number' && Number.isFinite(v) ? String(Math.round(v)) : 'null')
const d = (v) => (v instanceof Date ? q(iso(v)) : /^\d{4}-\d{2}-\d{2}/.test(String(v ?? '')) ? q(String(v).slice(0, 10)) : 'null')
const matriz = (nome) => XLSX.utils.sheet_to_json(wb.Sheets[nome], { header: 1, raw: true, defval: null })

// ── Base de inadimplência por mês ───────────────────────────────────────────
const ABAS = {
  '2025-05': 'BASE DE INADIMPLENCIA MAIO25', '2025-06': 'BASE DE INADIMPLENCIA JUNHO25', '2025-07': 'BASE DE INADIMPLENCIA JULHO25',
  '2025-08': 'BASE DE INADIMPLENCIA AGOSTO25', '2025-09': 'Página36', '2025-10': 'BASE DE INADIMPLENCIA OUTUBRO25',
  '2025-11': 'BASE DE INADIMPLENCIA NOVEMBRO2', '2025-12': 'BASE DE INADIMPLENCIA DEZEMBRO2', '2026-01': 'BASE DE INADIMPLENCIA JANEIRO26',
  '2026-02': 'BASE DE INADIMPLENCIA FEVEREIRO', '2026-03': 'BASE DE INADIMPLENCIA MARÇO26', '2026-04': 'BASE DE INADIMPLENCIA ABRIL26',
  '2026-05': 'BASE DE INADIMPLENCIA MAIO26', '2026-06': 'BASE DE INADIMPLENCIA JUNHO26', '2026-07': 'BASE DE INADIMPLENCIA JULHO26',
  '2026-08': 'BASE DE INADIMPLENCIA AGOSTO26', '2026-09': 'BASE DE INADIMPLENCIA SETEMBRO2',
}
const linhasBase = []
const resumo = []
for (const [mes, aba] of Object.entries(ABAS)) {
  const m = matriz(aba)
  const h = m.findIndex((r) => r && norm(r[0]).includes('do contrato de venda'))
  if (h < 0) { console.error('Cabeçalho não encontrado em', aba); continue }
  const head = m[h].map(norm)
  const col = (pred) => head.findIndex(pred)
  const c = {
    contrato: 0, situacao: col((x) => x.startsWith('situacao do contrato')), cnpj: col((x) => x === 'cnpj'), cliente: col((x) => x === 'cliente'),
    dataContrato: col((x) => x === 'data de contrato'), quarter: col((x) => x === 'quarter'),
    carteira: col((x) => x === 'carteira' || x.startsWith('ultima atualizacao')), tempo: col((x) => x.startsWith('tempo desde')),
    valor: col((x) => x === 'valor total vencido'), qtd: col((x) => x === 'quantidade vencidos'), aberto: col((x) => x.includes('em aberto')),
    total: col((x) => x.includes('faturado total')), media: col((x) => x.startsWith('media de atraso')), motivo: col((x) => x === 'motivo'),
  }
  let soma = 0, qtd = 0
  const vistos = new Set()
  for (const r of m.slice(h + 1)) {
    if (!r || !r[c.contrato] || typeof r[c.valor] !== 'number') continue
    const chave = `${r[c.contrato]}|${r[c.cliente]}`
    if (vistos.has(chave)) continue
    vistos.add(chave)
    const cnpj = c.cnpj >= 0 && r[c.cnpj] ? String(r[c.cnpj]).replace(/\D/g, '') : null
    const cart = r[c.carteira] ? String(r[c.carteira]).trim().toLowerCase() : null
    linhasBase.push(`(${q(mes + '-01')}, ${q(String(r[c.contrato]).trim())}, ${q(r[c.situacao])}, ${q(cnpj)}, ${q(String(r[c.cliente]).trim())}, ${d(r[c.dataContrato])}, ${q(r[c.quarter])}, ${q(cart && cart[0].toUpperCase() + cart.slice(1))}, ${i0(r[c.tempo])}, ${n(r[c.valor])}, ${i0(r[c.qtd]) === 'null' ? '0' : i0(r[c.qtd])}, ${c.aberto >= 0 ? i0(r[c.aberto]) : 'null'}, ${c.total >= 0 ? i0(r[c.total]) : 'null'}, ${c.media >= 0 ? n(r[c.media]) : 'null'}, ${c.motivo >= 0 ? q(r[c.motivo]) : 'null'})`)
    soma += r[c.valor]; qtd++
  }
  resumo.push(`${mes} ${qtd} contratos R$ ${soma.toFixed(2)}`)
}

// ── Cancelamentos de nota fiscal ────────────────────────────────────────────
const canc = matriz('CANCELAMENTOS DE NOTA FISCAL')
const hc = canc.findIndex((r) => r && norm(r[0]).startsWith('data emissao'))
const linhasCanc = []
const chavesCanc = new Set()
for (const r of canc.slice(hc + 1)) {
  if (!r || !(r[0] instanceof Date) || !r[4]) continue
  const nf = String(r[4]).trim()
  const dt = iso(r[0])
  if (chavesCanc.has(nf + dt)) continue
  chavesCanc.add(nf + dt)
  const just = String(r[8] ?? '').trim()
  linhasCanc.push(`(${q(dt)}, ${q(nf)}, ${q(r[3])}, ${q(r[5] ? String(r[5]).replace(/\D/g, '') : null)}, ${q(r[6])}, ${n(r[7]) === 'null' ? '0' : n(r[7])}, ${q(just.length >= 5 ? just : 'Cancelamento registrado na planilha (sem justificativa)')})`)
}

// ── Contratos por mês (linhas "Saldo de Contratos") ─────────────────────────
const fm = matriz('Fechamento Mensal')
const meses = fm[0].slice(1, 23).map((x) => iso(x))
const linha = (rot) => fm.find((r) => r && norm(r[0]) === norm(rot))
const at = linha('Saldo de Contratos - Ativos'), su = linha('Saldo de Contratos - Suspensos'), ca = linha('Saldo de Contratos - Cancelados')
const linhasCtr = []
meses.forEach((mes, i) => {
  if (typeof at[i + 1] === 'number' && typeof su[i + 1] === 'number' && typeof ca[i + 1] === 'number') linhasCtr.push(`(${q(mes.slice(0, 7) + '-01')}, ${at[i + 1]}, ${su[i + 1]}, ${ca[i + 1]})`)
})

const sql = `-- ProFin — carga histórica da planilha de fechamento (dados reais; rode UMA vez, depois da migration 0022).
-- Base de inadimplência (${resumo.length} meses), cancelamentos de nota fiscal (${linhasCanc.length}) e contratos por mês (${linhasCtr.length}).
-- Seguro rodar de novo: o que já existe é ignorado.
${resumo.map((x) => '--   ' + x).join('\n')}

insert into public.fechamento_inadimplentes (competencia, numero_contrato, situacao_contrato, cnpj, cliente, data_contrato, quarter, carteira, meses_assinatura, valor_vencido, qtd_vencidos, qtd_faturado_aberto, qtd_faturado_total, media_atraso_dias, motivo, origem)
select v.competencia::date, v.numero_contrato, v.situacao_contrato, v.cnpj, v.cliente, v.data_contrato::date, v.quarter, v.carteira, v.meses_assinatura::int, v.valor_vencido::numeric, v.qtd_vencidos::int, v.qtd_faturado_aberto::int, v.qtd_faturado_total::int, v.media_atraso_dias::numeric, v.motivo, 'planilha' from (values
${linhasBase.join(',\n')}
) as v (competencia, numero_contrato, situacao_contrato, cnpj, cliente, data_contrato, quarter, carteira, meses_assinatura, valor_vencido, qtd_vencidos, qtd_faturado_aberto, qtd_faturado_total, media_atraso_dias, motivo)
on conflict (competencia, numero_contrato, cliente) do nothing;

insert into public.nf_cancelamentos (data_emissao, numero_nf, numero_contrato, cnpj, cliente, valor_total, justificativa, origem)
select v.data_emissao::date, v.numero_nf, v.numero_contrato, v.cnpj, v.cliente, v.valor_total::numeric, v.justificativa, 'planilha' from (values
${linhasCanc.join(',\n')}
) as v (data_emissao, numero_nf, numero_contrato, cnpj, cliente, valor_total, justificativa)
on conflict (numero_nf, data_emissao) do nothing;

insert into public.fechamento_contratos (competencia, ativos, suspensos, cancelados, origem)
select v.competencia::date, v.ativos::int, v.suspensos::int, v.cancelados::int, 'planilha' from (values
${linhasCtr.join(',\n')}
) as v (competencia, ativos, suspensos, cancelados)
on conflict (competencia) do nothing;
`
mkdirSync('supabase/historico', { recursive: true })
writeFileSync('supabase/historico/22_carga_historica_planilha.sql', sql)
console.log(resumo.join('\n'))
console.log(`cancelamentos: ${linhasCanc.length} · contratos por mês: ${linhasCtr.length} · linhas de base: ${linhasBase.length}`)

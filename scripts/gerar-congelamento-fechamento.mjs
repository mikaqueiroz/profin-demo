// Gera supabase/historico/42_congelar_fechamento_planilha.sql a partir da aba "Fechamento Mensal" da planilha
// "Fechamento Financeiro - Contas a Receber": cada mês vira um fechamento gravado (snapshot_indicadores) com os VALORES DA PLANILHA.
// Uso: node scripts/gerar-congelamento-fechamento.mjs "caminho/da/planilha.xlsx" [AAAA-MM último mês a congelar]
// O arquivo gerado só tem totais da empresa (sem clientes): ainda assim fica em supabase/historico, fora das migrations e do demo.
import { readFileSync, writeFileSync } from 'node:fs'
import XLSX from 'xlsx'

const arquivo = process.argv[2]
const ultimo = process.argv[3] ?? '2026-09'
if (!arquivo) { console.error('Informe o caminho da planilha.'); process.exit(1) }
const wb = XLSX.read(readFileSync(arquivo), { cellDates: true })
const m = XLSX.utils.sheet_to_json(wb.Sheets['Fechamento Mensal'], { header: 1, raw: true, defval: null })
const norm = (v) => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()
const iso = (d) => new Date(d.getTime() + 12 * 3600e3).toISOString().slice(0, 10)

// colunas = meses da linha de cabeçalho (primeira linha com datas)
const cab = m[0]
const colunas = cab.map((v, i) => (v instanceof Date ? { i, mes: iso(v).slice(0, 7) } : null)).filter(Boolean)
const linha = (pred, desde = 0) => { const k = m.findIndex((r, i) => i >= desde && pred(norm(r?.[0]))); return k < 0 ? null : k }
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 1e6) / 1e6 : null)
const val = (k, i) => (k == null ? null : num(m[k]?.[i]))

const L = {
  prev: linha((x) => x.startsWith('previsao de recebimento')), rec: linha((x) => x.startsWith('recebidos total')), recAc: linha((x) => x.startsWith('recebidos acumulado')),
  pRec: linha((x) => x.startsWith('% recebimento') && !x.includes('atraso')), atr: linha((x) => x.startsWith('recebimento em atraso')), pAtr: linha((x) => x.startsWith('% recebimento em atraso')),
  perd: linha((x) => x.startsWith('saldo de baixa')), acum: linha((x) => x.startsWith('saldo inadimplencia acumul')), mes: linha((x) => x.startsWith('saldo inadimplencia mensal')),
  a30: linha((x) => x.startsWith('inadimplencia 30')), tick: linha((x) => x.startsWith('ticket medio')), pAnual: linha((x) => x === '% anual'), pMes: linha((x) => x === '% mensal'),
  taxa: linha((x) => x.startsWith('% taxa de inadimplencia') && !x.includes('sem')), taxaSem: linha((x) => x.startsWith('% taxa de inadimplencia') && x.includes('sem')),
  rj: linha((x) => x.startsWith('recuperacao judicial')), recI: linha((x) => x.startsWith('recuperacao de inadimplencia')), ren: linha((x) => x === 'renegociacao'),
  desc: linha((x) => x.startsWith('desconto concedido')), juros: linha((x) => x.startsWith('juros e multa')), nfs: linha((x) => x.startsWith('nfs canceladas')),
  cAt: linha((x) => x.includes('saldo de contratos') && x.includes('ativo')), cSu: linha((x) => x.includes('saldo de contratos') && x.includes('suspens')), cCa: linha((x) => x.includes('saldo de contratos') && x.includes('cancel')),
}
const seg = linha((x) => x.startsWith('segmentacao de recebimento'))
const faixas = ['De 1 a 5 dias', 'De 6 a 10 dias', 'De 11 a 15 dias', 'De 16 a 30 dias', 'De 31 a 60 dias', 'De 61 a 90 dias', 'Acima de 91 dias']
const faixaLinhas = faixas.map((f) => linha((x) => x === norm(f), seg))
for (const [k, v] of Object.entries(L)) if (v == null) console.error('linha não encontrada:', k)

const out = []
const resumo = []
for (const { i, mes } of colunas) {
  if (mes > ultimo) continue
  const ano = Number(mes.slice(0, 4)), mm = Number(mes.slice(5, 7))
  const fim = new Date(Date.UTC(ano, mm, 0)).toISOString().slice(0, 10)
  const acum = val(L.acum, i), tick = val(L.tick, i)
  const f = {
    competencia: mes + '-01', data_corte: fim,
    previsao_recebimento: val(L.prev, i), recebidos_total: val(L.rec, i), pct_recebimento: val(L.pRec, i),
    recebimento_atraso: val(L.atr, i), pct_recebimento_atraso: val(L.pAtr, i),
    atraso_faixas: faixas.map((nome, k) => ({ faixa: nome, valor: val(faixaLinhas[k], i) ?? 0 })),
    perdas: val(L.perd, i) ?? 0, juros_multa_recebidos: val(L.juros, i),
    saldo_inadimplencia_acumulado: acum, saldo_inadimplencia_mes: val(L.mes, i), saldo_30_180: val(L.a30, i),
    qtd_titulos_vencidos: acum != null && tick ? Math.round(acum / tick) : null, ticket_medio: tick,
    pct_inadimplencia_mes: val(L.pMes, i), taxa_inadimplencia: val(L.taxa, i), taxa_inadimplencia_sem_rj: val(L.taxaSem, i),
    recuperacao_judicial_total: val(L.rj, i), recuperacao_inadimplencia: val(L.recI, i), desconto_concedido: val(L.desc, i),
    renegociacao: val(L.ren, i), renegociacao_sem_previsao: val(L.ren, i) == null, nfs_canceladas: val(L.nfs, i),
    contratos: val(L.cAt, i) != null && val(L.cSu, i) != null && val(L.cCa, i) != null ? { ativos: val(L.cAt, i), suspensos: val(L.cSu, i), cancelados: val(L.cCa, i) } : null,
    // linhas derivadas que a planilha guarda prontas: o sistema as usa no lugar do cálculo
    previsao_12m: val(L.recAc, i), pct_anual: val(L.pAnual, i),
  }
  const json = JSON.stringify(f).replace(/'/g, "''")
  out.push(`insert into public.snapshot_indicadores (competencia, indicadores)
values ('${mes}-01', jsonb_build_object('fechamento', '${json}'::jsonb, 'origem', 'planilha'))
on conflict (competencia) do update set indicadores = coalesce(public.snapshot_indicadores.indicadores, '{}'::jsonb) || jsonb_build_object('fechamento', excluded.indicadores -> 'fechamento', 'origem', 'planilha');`)
  resumo.push(`${mes}: recebidos ${f.recebidos_total} · acumulada ${f.saldo_inadimplencia_acumulado} · 30-180 ${f.saldo_30_180} · taxa ${f.taxa_inadimplencia}`)
}
const sql = `-- ProFin — congela os meses antigos do Fechamento mensal com os VALORES DA PLANILHA (aba "Fechamento Mensal"), de ${colunas[0]?.mes} a ${ultimo}.
-- Gerado por scripts/gerar-congelamento-fechamento.mjs. Rode no SQL Editor DEPOIS da atualização 42_fechamento_congelado_planilha.sql.
-- Cada mês vira um fechamento gravado (✓): a matriz passa a mostrar exatamente os números da planilha (inclusive os digitados à mão). Pode ser rodado de novo.
-- Se o mês já tinha um fechamento do sistema, só o bloco "fechamento" é substituído; o restante do registro é mantido.

${out.join('\n\n')}
`
writeFileSync('supabase/historico/42_congelar_fechamento_planilha.sql', sql)
console.log(`${out.length} meses gerados`)
console.log(resumo.join('\n'))

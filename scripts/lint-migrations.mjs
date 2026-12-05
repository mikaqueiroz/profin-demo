// Checagens estáticas das migrations (rodam em segundos, sem banco). Falha com código 1 se achar problema novo.
//  1. Cada migration termina registrando a própria versão: select public.registrar_versao(N, '...') com N = número do arquivo (a partir da 0117).
//  2. Bloco DO/instrução solta que chama, direto ou por dentro de outras funções, uma função que exige perfil (has_role → raise): no SQL Editor não há usuário logado e a migração para no meio
//     (foi o caso da 0177). Use uma função interna (prefixo _) sem a checagem.
//  3. fat_calcular só pode ser redefinida junto com as etapas do orquestrador (reajustes pendentes, cálculo base e contratos anuais) — senão elas se perdem.
// Problemas já existentes antes deste lint ficam em BASE_ANTIGA (não devem crescer).
import { readdirSync, readFileSync } from 'node:fs'

const BASE_ANTIGA = new Set([])   // preenchido abaixo, se necessário: "NNNN:funcao"
const arquivos = readdirSync('supabase/migrations').filter((f) => /^\d{4}_.*\.sql$/.test(f)).sort()
const erros = []

// ── definições de função (a última vence) ──
const defs = new Map()   // nome -> { arquivo, corpo }
const quebra = /\n(?=create or replace function|create or replace view|create view|create trigger|create table|grant |revoke |do \$\$|do \$do\$|select public\.registrar_versao|alter |drop )/i
for (const f of arquivos) {
  const txt = readFileSync(`supabase/migrations/${f}`, 'utf8').replace(/\r\n/g, '\n')
  for (const pedaco of txt.split(quebra)) {
    const m = /^create or replace function\s+(?:public\.)?(\w+)\s*\(/i.exec(pedaco)
    if (m) defs.set(m[1], { arquivo: f, corpo: pedaco })
  }
}
const nomes = [...defs.keys()]
const exigePerfil = (corpo) => /if\s+not\s+public\.has_role\([^)]*\)\s+then\s+raise/i.test(corpo) && !/auth\.uid\(\)\s+is\s+not\s+null\s+and\s+not\s+public\.has_role/i.test(corpo)
const chamadas = (corpo, proprio) => nomes.filter((n) => n !== proprio && new RegExp(`\\b${n}\\s*\\(`).test(corpo))
const bloqueada = new Set([...defs].filter(([, d]) => exigePerfil(d.corpo)).map(([n]) => n))
for (let mudou = true; mudou;) {
  mudou = false
  for (const [n, d] of defs) if (!bloqueada.has(n) && chamadas(d.corpo, n).some((c) => bloqueada.has(c))) { bloqueada.add(n); mudou = true }
}

for (const f of arquivos) {
  const num = Number(f.slice(0, 4))
  const txt = readFileSync(`supabase/migrations/${f}`, 'utf8').replace(/\r\n/g, '\n')
  // 1. versão registrada
  if (num >= 117) {
    const v = [...txt.matchAll(/registrar_versao\(\s*(\d+)\s*,/g)].map((x) => Number(x[1]))
    if (!v.includes(num)) erros.push(`${f}: falta "select public.registrar_versao(${num}, '...')" no fim`)
  }
  // 2. blocos DO e selects soltos que chamam função que exige perfil
  // só o que roda na hora da migração: blocos DO e selects/performs fora de corpo de função
  const soltos = []
  let fora = ''
  let pos = 0
  for (const m of txt.matchAll(/\$(\w*)\$[\s\S]*?\$\1\$/g)) {
    const antes = txt.slice(pos, m.index)
    fora += antes
    pos = m.index + m[0].length
    if (/\bdo\s*$/i.test(antes)) soltos.push(m[0])
  }
  fora += txt.slice(pos)
  for (const s of fora.matchAll(/^\s*(?:select|perform)\s+(?:public\.)?(\w+)\s*\(/gim)) if (s[1] !== 'registrar_versao') soltos.push(s[0])
  for (const bloco of soltos) for (const n of nomes) {
    if (!bloqueada.has(n) || !new RegExp(`\\b${n}\\s*\\(`).test(bloco)) continue
    const chave = `${f.slice(0, 4)}:${n}`
    if (!BASE_ANTIGA.has(chave)) erros.push(`${f}: bloco que roda na migração chama ${n}(), que exige perfil (has_role) e falharia no SQL Editor — use uma função interna sem a checagem`)
  }
}
// 3. orquestrador do cálculo
const calc = defs.get('fat_calcular')
if (calc) for (const parte of ['_fat_calcular_base', '_fat_reajustes_pendentes', '_fat_anuais_aplicar']) if (!calc.corpo.includes(parte)) erros.push(`${calc.arquivo}: fat_calcular foi redefinida sem a etapa ${parte} — as etapas do orquestrador (0167/0178) se perderiam`)

// 4. migração que muda a regra do cálculo precisa pedir o recálculo do mês em andamento (fat_marcar_recalculo, 0192); senão os valores ficam na regra antiga até alguém clicar em Calcular
const REGRA_DO_CALCULO = ['_fat_calcular_base', 'fat_calcular', '_fat_anuais_aplicar', '_fat_reajustes_pendentes', 'fat_qtd_indicacoes', 'fat_modelo_servicos', 'vw_fat_linhas', 'vw_fat_unidade_inativa']
for (const f of arquivos) {
  if (Number(f.slice(0, 4)) < 193) continue
  const txt = readFileSync(`supabase/migrations/${f}`, 'utf8').replace(/\r\n/g, '\n')
  const mudou = [...txt.matchAll(/create or replace (?:function|view)\s+(?:public\.)?(\w+)/gi)].map((m) => m[1]).filter((n) => REGRA_DO_CALCULO.includes(n))
  if (mudou.length && !/fat_marcar_recalculo\s*\(/.test(txt)) erros.push(`${f}: muda a regra do cálculo (${[...new Set(mudou)].join(', ')}) sem chamar select public.fat_marcar_recalculo('motivo'); — o mês em andamento não seria recalculado sozinho`)
}

if (erros.length) { console.error(`Lint das migrations: ${erros.length} problema(s)\n- ${[...new Set(erros)].join('\n- ')}`); process.exit(1) }
console.log(`Lint das migrations OK (${arquivos.length} arquivos, ${defs.size} funções, ${bloqueada.size} exigem perfil)`)

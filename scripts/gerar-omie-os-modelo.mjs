// Gera src/lib/omieOsModelo.ts a partir do modelo Omie_Ordens_Servico (aba Omie_Ordens_Servico, colunas B em diante: dicas na linha 4 e títulos na linha 5).
// Uso: node scripts/gerar-omie-os-modelo.mjs <caminho do Omie_Ordens_Servico_vX.xlsx>
import fs from 'node:fs'
import XLSX from 'xlsx'
const arq = process.argv[2]
if (!arq) { console.error('Informe o caminho do modelo do Omie.'); process.exit(1) }
const wb = XLSX.read(fs.readFileSync(arq))
const rs = XLSX.utils.sheet_to_json(wb.Sheets.Omie_Ordens_Servico, { header: 1, defval: '' })
const versao = String(rs[1]?.[3] ?? '').trim()
const dicas = rs[3], titulos = rs[4]
const colunas = []
for (let i = 1; i < titulos.length; i++) { if (!String(titulos[i]).trim()) continue; colunas.push({ titulo: String(titulos[i]).replace(/\s*\n\s*/g, ' ').trim(), dica: String(dicas[i] ?? '').replace(/\s*\n\s*/g, ' ').trim() }) }
const corpo = `// Colunas da planilha de importação de ordens de serviço do Omie (Omie_Ordens_Servico v${versao}, aba Omie_Ordens_Servico, a partir da coluna B). GERADO do modelo do Omie: não editar à mão (scripts/gerar-omie-os-modelo.mjs).
export interface ColunaOsOmie { titulo: string; dica: string }
export const VERSAO_OS_OMIE = ${JSON.stringify(versao)}
export const COLUNAS_OS_OMIE: ColunaOsOmie[] = [
${colunas.map((c) => `  ${JSON.stringify(c)},`).join('\n')}
]
`
fs.writeFileSync(new URL('../src/lib/omieOsModelo.ts', import.meta.url), corpo)
console.log(`${colunas.length} colunas, versão ${versao}`)

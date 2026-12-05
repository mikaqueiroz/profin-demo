// Dados extras dos contratos para a exportação com colunas à escolha: campos do contrato, perfil de renovação, datas, envio ao Omie e (só se pedido) os serviços.
import { getClient } from './client'
import { getLinhasOmie, type ContratoEnvio, type ContratoLinha } from './contratosCad'
import { getDatasContratos } from './omiePadroes'
import type { CamposContratoExport, DadosExport, PerfilRenovacaoExport } from '@/features/contratos/colunasExport'

const LOTE = 200

export async function carregarDadosExport(contratos: ContratoLinha[], envio: Map<string, ContratoEnvio>, comServicos: boolean): Promise<DadosExport[]> {
  const c = await getClient()
  const numeros = contratos.map((x) => x.numero)
  const campos = new Map<string, CamposContratoExport>(); const perfis = new Map<string, PerfilRenovacaoExport>()
  for (let i = 0; i < numeros.length; i += LOTE) {
    const lote = numeros.slice(i, i + LOTE)
    for (const k of await c.select<CamposContratoExport>('contratos', { in: { numero: lote } })) campos.set(k.numero, k)
    for (const p of await c.select<PerfilRenovacaoExport>('renovacao_perfil', { in: { numero_contrato: lote } })) perfis.set(p.numero_contrato, p)
  }
  const datas = new Map((await getDatasContratos(numeros)).map((d) => [d.numero, d] as const))
  const servicos = new Map<string, string[]>()
  if (comServicos) {
    for (const l of await getLinhasOmie(numeros)) {
      if (!l.codigo_produto) continue
      const t = `${l.codigo_produto}${l.produto ? ` ${l.produto}` : ''}`
      const lista = servicos.get(l.contrato) ?? []
      if (!lista.includes(t)) lista.push(t)
      servicos.set(l.contrato, lista)
    }
  }
  return contratos.map((x) => ({ c: x, k: campos.get(x.numero), p: perfis.get(x.numero), d: datas.get(x.numero), envio: envio.get(x.numero), servicos: comServicos ? (servicos.get(x.numero) ?? []).join('; ') : undefined }))
}

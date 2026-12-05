// Apuração de impostos do mês: pontos de atenção e planilha exportada (abas no padrão da “Apuração Impostos Federal_Estadual e Municipal” enviada à Contabix).
import { aba, type AbaXlsx } from './exportXlsx'
import type { Apuracao, EntradaApuracao, SituacaoEntrada } from '@/data/apuracao'
import type { NfeImport, NfseLinha } from './fechamentoContabilXlsx'

export const SIT_ROTULO: Record<SituacaoEntrada, string> = {
  difal: 'DIFAL', nao_cobrado: 'Não cobrado', dentro_sc: 'Dentro de SC', sem_efeito: 'Sem efeito fiscal', sem_uf: 'Sem estado', cancelada: 'Cancelada',
}

export const brlTxt = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const dataBR = (d: string | null) => (d ? `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}` : '')

export interface Ponto { tom: 'warn' | 'neutral'; titulo: string; texto: string; impacto?: number }

/** Os “pontos de atenção” que a planilha trazia à mão, agora montados dos números do mês. */
export function pontosDeAtencao(a: Apuracao): Ponto[] {
  const p: Ponto[] = []
  if (a.entradas_sem_uf > 0) p.push({ tom: 'warn', titulo: 'Compras sem estado do fornecedor', texto: `${a.entradas_sem_uf} NF-e de entrada (${brlTxt(a.entradas_sem_uf_valor)}) estão sem o estado do fornecedor e ficam fora do DIFAL até ele ser informado. O estado fica lembrado por CNPJ para os próximos meses.`, impacto: a.entradas_sem_uf_valor })
  const saldoPis = a.pis_nc_saldo_credor; const saldoCof = a.cofins_nc_saldo_credor
  if (saldoPis > 0 || saldoCof > 0) {
    const info = a.entradas.filter((e) => e.sit !== 'cancelada' && e.sit !== 'sem_efeito' && /inform/i.test(e.categorias ?? ''))
    const infoPis = info.reduce((s, e) => s + e.valor_pis, 0); const infoCof = info.reduce((s, e) => s + e.valor_cofins, 0)
    p.push({ tom: 'warn', titulo: 'PIS/COFINS não cumulativo com saldo credor', texto: `Os créditos das compras superam os débitos: PIS ${brlTxt(saldoPis)} e COFINS ${brlTxt(saldoCof)} de crédito sobrando; a guia vai a zero.${infoPis + infoCof > 0 ? ` Há ${brlTxt(infoPis)} de PIS e ${brlTxt(infoCof)} de COFINS de crédito em equipamentos de informática: se forem ativo imobilizado, o crédito é pela depreciação, não na compra.` : ''} Confirme com a Contabix.`, impacto: saldoPis + saldoCof })
  }
  if (a.credito_pis + a.credito_cofins > 0) p.push({ tom: 'neutral', titulo: 'Créditos sobre uso e consumo', texto: `Só compras para revenda geram crédito de PIS/COFINS; o critério adotado é tomar o crédito destacado nas notas de entrada (como em 08/2026). Validar com a Contabix. Créditos usados: PIS ${brlTxt(a.credito_pis)} e COFINS ${brlTxt(a.credito_cofins)}, ${a.credito_origem === 'entradas' ? 'somados das NF-e de entrada' : 'digitados no fechamento contábil'}.` })
  if (a.credito_origem === 'entradas' && a.credito_pis_digitado != null && (Math.abs(a.credito_pis_digitado - a.credito_pis) >= 0.05 || Math.abs((a.credito_cofins_digitado ?? 0) - a.credito_cofins) >= 0.05))
    p.push({ tom: 'warn', titulo: 'Crédito diferente do informado no fechamento contábil', texto: `Nas NF-e de entrada: PIS ${brlTxt(a.credito_pis)} e COFINS ${brlTxt(a.credito_cofins)}. No fechamento contábil estão ${brlTxt(a.credito_pis_digitado)} e ${brlTxt(a.credito_cofins_digitado ?? 0)}. Acerte um dos dois.` })
  if (a.nao_cobrado_informatica_valor > 0) p.push({ tom: 'warn', titulo: 'Informática tratada como sem DIFAL', texto: `${brlTxt(a.nao_cobrado_informatica_valor)} em equipamentos de informática de fora de SC estão como “alíquota interna de 12%”. Se a Contabix não confirmar a redução, o DIFAL sobe ${brlTxt(a.nao_cobrado_informatica_difal)}.`, impacto: a.nao_cobrado_informatica_difal })
  const alta = a.entradas.filter((e) => e.sit === 'difal' && !e.aliquota_ajustada)
  if (alta.length) p.push({ tom: 'neutral', titulo: 'Alíquota interestadual padrão de 12%', texto: `${alta.length} nota(s) usam 12%. Produto importado vem com 4% no ICMS da nota; nesse caso ajuste a alíquota na nota (o DIFAL muda).` })
  const comTrib = a.saidas_fora_de_venda_com_imposto
  if (comTrib.length) p.push({ tom: 'warn', titulo: 'Saída que não é venda com imposto destacado', texto: `NF-e ${comTrib.map((s) => `${s.numero} (PIS ${brlTxt(s.pis)}, COFINS ${brlTxt(s.cofins)}${s.icms ? `, ICMS ${brlTxt(s.icms)}` : ''})`).join(', ')}: ficam fora do débito (não são venda). Revisar o CST do produto/operação no Omie.`, impacto: comTrib.reduce((s, x) => s + x.pis + x.cofins + x.icms, 0) })
  if (a.perdas_qtd > 0) p.push({ tom: 'neutral', titulo: 'Perdas do mês', texto: `${a.perdas_qtd} título(s) baixado(s) como perda (${brlTxt(a.perdas_valor)}). São NFs de serviço, não multas, e não entram na base. Confirmar o tratamento com a Contabix.` })
  if (a.nfse_canceladas > 0) p.push({ tom: 'neutral', titulo: 'NFS-e canceladas', texto: `${a.nfse_canceladas} NFS-e cancelada(s) (${brlTxt(a.nfse_canceladas_valor)}) ficam fora da base de ISS e de PIS/COFINS cumulativos. O relatório é filtrado pela emissão no mês: cancelamentos de notas de meses anteriores feitos neste mês não aparecem aqui; confirme se houve algum.` })
  if (a.multas_recebidas_qtd > 0) p.push({ tom: 'neutral', titulo: 'Multas recebidas', texto: `${a.multas_recebidas_qtd} multa(s) recebida(s) no mês, ${brlTxt(a.multas_recebidas_bruto)} pelo valor bruto (antes das retenções): PIS 1,65% e COFINS 7,6%. Os recibos de multa ficam fora do ISS.` })
  if (a.ret_pis_cumulativo != null) p.push({ tom: 'neutral', titulo: 'Retenções sofridas', texto: `Retenções de PIS ${brlTxt(a.ret_pis_cumulativo)} e COFINS ${brlTxt(a.ret_cofins_cumulativo ?? 0)} (relatório Recebimentos – Apuração Fiscal): confirme a competência e se são somente de implantação.` })
  return p
}

/** Linha da tabela de guias (a mesma da tela e da aba CONFERÊNCIA). */
export interface LinhaGuia { tributo: string; debito: number; creditos: number; guia: number; contabix: number | null; composicao: string }
export function linhasGuias(a: Apuracao): LinhaGuia[] {
  return [
    { tributo: 'ISS', debito: a.base_servicos, creditos: 0, guia: a.iss, contabix: a.contabix.iss, composicao: '2% sobre as NFS-e de serviço autorizadas (sem multas/recibos e canceladas)' },
    { tributo: 'ICMS próprio + DIFAL', debito: a.icms_debito + a.difal, creditos: 0, guia: a.icms_guia, contabix: a.contabix.icms, composicao: `${a.saidas_venda_valor > 0 ? 'ICMS das vendas de produto + ' : 'Sem vendas de produto: '}DIFAL de uso e consumo de compras fora de SC` },
    { tributo: 'PIS cumulativo (faturamento)', debito: a.pis_c_debito, creditos: -a.ret_pis_c, guia: a.pis_c_guia, contabix: a.contabix.pis_c, composicao: '0,65% sobre serviços (–) retenções sofridas' },
    { tributo: 'COFINS cumulativo (faturamento)', debito: a.cofins_c_debito, creditos: -a.ret_cofins_c, guia: a.cofins_c_guia, contabix: a.contabix.cofins_c, composicao: '3% sobre serviços (–) retenções sofridas' },
    { tributo: 'PIS não cumulativo', debito: a.pis_nc_debito, creditos: -a.credito_pis, guia: a.pis_nc_guia, contabix: a.contabix.pis_nc, composicao: 'Vendas de produto + multas 1,65% + receitas financeiras 0,65% (–) créditos das entradas' },
    { tributo: 'COFINS não cumulativo', debito: a.cofins_nc_debito, creditos: -a.credito_cofins, guia: a.cofins_nc_guia, contabix: a.contabix.cofins_nc, composicao: 'Vendas de produto + multas 7,6% + receitas financeiras 4% (–) créditos das entradas' },
  ]
}

/** As abas da planilha: CONFERÊNCIA, GUIAS, DIFAL, NÃO COBRADO DIFAL, e as bases (entradas, saídas, serviços, canceladas). */
interface Conf { a: string; b?: number | string | null; c?: number | string | null; d?: number | string | null; e?: string | null; f?: string | null }
export function montarAbasApuracao(a: Apuracao, nfse: NfseLinha[], saidas: NfeImport[]): AbaXlsx[] {
  const guias = linhasGuias(a)
  const conferencia: Conf[] = [
    { a: `Apuração de Impostos – Competência ${a.competencia.slice(5, 7)}/${a.competencia.slice(0, 4)}` }, { a: `ISS, ICMS (incl. DIFAL), PIS e COFINS · prazo de envio à Contabix: ${dataBR(a.prazo_contabix)}` }, { a: '' },
    { a: '1. Validação do ISS', b: 'Apuração', c: 'Prefeitura', d: 'Diferença', e: 'Observação' },
    { a: 'Base de serviços (NFS-e autorizadas)', b: a.base_servicos, c: a.prefeitura_total, d: a.prefeitura_total == null ? null : Math.round((a.base_servicos - a.prefeitura_total) * 100) / 100, e: `${a.nfse_qtd} NFS-e autorizadas; ${a.nfse_canceladas} canceladas (${brlTxt(a.nfse_canceladas_valor)}) fora da base` },
    { a: 'ISS 2% (conferência com a coluna “Valor ISS” do Omie)', b: a.iss, c: a.iss_nfse, d: Math.round((a.iss - a.iss_nfse) * 100) / 100 },
    { a: '' }, { a: '2. Resumo das guias (conferência com a Contabix)', b: 'Débito / base', c: 'Créditos / deduções', d: 'A recolher (Prometa)', e: 'Contabix' },
    ...guias.map((g) => ({ a: g.tributo, b: g.debito, c: g.creditos, d: g.guia, e: g.contabix == null ? '' : String(g.contabix), f: g.composicao })),
    { a: 'TOTAL', d: a.total_guias },
    { a: '' }, { a: '3. Pontos de atenção – levar à Contabix antes de fechar' },
    ...pontosDeAtencao(a).map((p, i) => ({ a: `${i + 1}. ${p.titulo}`, b: p.texto, c: p.impacto ?? null })),
  ]
  const g = [
    { a: 'ICMS (Posterga)', b: '' }, { a: 'Saídas (débito de ICMS das vendas)', b: a.icms_debito }, { a: 'Entradas (crédito de ICMS)', b: 0 }, { a: 'DIFAL', b: a.difal }, { a: 'Guia', b: a.icms_guia }, { a: 'Contabix', b: a.contabix.icms }, { a: '' },
    { a: 'ISS - dia 20 (Posterga)', b: '' }, { a: 'Saídas (base de serviços)', b: a.base_servicos }, { a: 'Guia (2%)', b: a.iss }, { a: 'Contabix', b: a.contabix.iss }, { a: '' },
    { a: 'COFINS FATURAMENTO (cumulativo) - dia 25 (Antecipa)', b: '' }, { a: 'Saídas de serviço (3%)', b: a.cofins_c_debito }, { a: 'Retenções PIS/COFINS (Recebimentos – Apuração Fiscal)', b: -a.ret_cofins_c }, { a: 'Guia', b: a.cofins_c_guia }, { a: 'Contabix', b: a.contabix.cofins_c }, { a: '' },
    { a: 'PIS FATURAMENTO (cumulativo) - dia 25 (Antecipa)', b: '' }, { a: 'Saídas de serviço (0,65%)', b: a.pis_c_debito }, { a: 'Retenções PIS/COFINS (Recebimentos – Apuração Fiscal)', b: -a.ret_pis_c }, { a: 'Guia', b: a.pis_c_guia }, { a: 'Contabix', b: a.contabix.pis_c }, { a: '' },
    { a: 'COFINS NÃO CUMULATIVO - Produto - dia 25 (Antecipa)', b: '' }, { a: 'Saídas: vendas de produto', b: a.cofins_venda }, { a: 'Multas recebidas (7,6% sobre o valor bruto)', b: a.multas_cofins }, { a: 'Receitas financeiras (4%)', b: a.fin_cofins }, { a: 'Entradas (créditos)', b: -a.credito_cofins }, { a: 'Guia', b: a.cofins_nc_guia }, { a: 'Saldo credor', b: a.cofins_nc_saldo_credor }, { a: 'Contabix', b: a.contabix.cofins_nc }, { a: '' },
    { a: 'PIS NÃO CUMULATIVO - Produto - dia 25 (Antecipa)', b: '' }, { a: 'Saídas: vendas de produto', b: a.pis_venda }, { a: 'Multas recebidas (1,65% sobre o valor bruto)', b: a.multas_pis }, { a: 'Receitas financeiras (0,65%)', b: a.fin_pis }, { a: 'Entradas (créditos)', b: -a.credito_pis }, { a: 'Guia', b: a.pis_nc_guia }, { a: 'Saldo credor', b: a.pis_nc_saldo_credor }, { a: 'Contabix', b: a.contabix.pis_nc }, { a: '' },
    { a: 'Receitas financeiras e multas (base do não cumulativo)', b: '' }, { a: 'Multas recebidas (valor bruto)', b: a.multas_recebidas_bruto }, { a: 'Juros e multas do mês (DRE)', b: a.fin_juros_multas }, { a: 'Rendimentos de aplicações', b: a.fin_rendimentos }, { a: 'Descontos obtidos', b: a.fin_descontos },
  ]
  const difalLinhas = a.entradas.filter((e) => e.sit === 'difal')
  const naoCobrado = a.entradas.filter((e) => e.sit === 'nao_cobrado')
  const colEntrada = [
    { titulo: 'Documento', valor: (x: EntradaApuracao) => x.numero }, { titulo: 'Série', valor: (x: EntradaApuracao) => x.serie }, { titulo: 'Data', valor: (x: EntradaApuracao) => x.data_emissao }, { titulo: 'Fornecedor', valor: (x: EntradaApuracao) => x.cliente, largura: 40 },
    { titulo: 'CNPJ', valor: (x: EntradaApuracao) => x.cnpj, largura: 20 }, { titulo: 'Estado', valor: (x: EntradaApuracao) => x.uf }, { titulo: 'Valor contábil', valor: (x: EntradaApuracao) => x.valor },
  ]
  return [
    aba('CONFERÊNCIA', conferencia, [{ titulo: 'Item', valor: (x) => x.a, largura: 52 }, { titulo: 'Apuração', valor: (x) => x.b ?? null, largura: 22 }, { titulo: 'Créditos / Prefeitura', valor: (x) => x.c ?? null, largura: 20 }, { titulo: 'A recolher / Diferença', valor: (x) => x.d ?? null, largura: 20 },
      { titulo: 'Contabix', valor: (x) => x.e ?? null, largura: 14 }, { titulo: 'Composição', valor: (x) => x.f ?? null, largura: 70 }]),
    aba('GUIAS', g, [{ titulo: 'Relatório de Faturamento Mensal - Informações para apuração', valor: (x) => x.a, largura: 62 }, { titulo: 'Valor', valor: (x) => x.b ?? null, largura: 18 }]),
    aba('DIFAL', difalLinhas, [...colEntrada, { titulo: 'Interestadual', valor: (x: EntradaApuracao) => x.aliquota_interestadual }, { titulo: 'ICMS interestadual', valor: (x: EntradaApuracao) => x.icms_interestadual }, { titulo: 'Base interna', valor: (x: EntradaApuracao) => x.base_interna },
      { titulo: 'ICMS interno (17%)', valor: (x: EntradaApuracao) => x.icms_interno }, { titulo: 'DIFAL', valor: (x: EntradaApuracao) => x.difal }, { titulo: 'Observação', valor: (x: EntradaApuracao) => x.observacao, largura: 36 }]),
    aba('NÃO COBRADO DIFAL', naoCobrado, [...colEntrada, { titulo: 'Categorias', valor: (x: EntradaApuracao) => x.categorias, largura: 36 }, { titulo: 'Tratamento', valor: (x: EntradaApuracao) => x.tratamento_ajustado ? 'Ajustado na nota' : 'Regra de categoria' },
      { titulo: 'Motivo', valor: (x: EntradaApuracao) => x.motivo_regra ?? x.observacao, largura: 60 }, { titulo: 'DIFAL se cobrado', valor: (x: EntradaApuracao) => x.difal_se_cobrado }]),
    aba('E - Produtos', a.entradas, [{ titulo: 'Tratamento', valor: (x: EntradaApuracao) => SIT_ROTULO[x.sit] }, ...colEntrada, { titulo: 'Situação', valor: (x: EntradaApuracao) => x.situacao }, { titulo: 'Categorias', valor: (x: EntradaApuracao) => x.categorias, largura: 36 },
      { titulo: 'Natureza da Operação', valor: (x: EntradaApuracao) => x.natureza, largura: 36 }, { titulo: 'Valor do ICMS', valor: (x: EntradaApuracao) => x.valor_icms }, { titulo: 'Valor do PIS', valor: (x: EntradaApuracao) => x.valor_pis }, { titulo: 'Valor do COFINS', valor: (x: EntradaApuracao) => x.valor_cofins }]),
    aba('S - Produtos', saidas, [{ titulo: 'Emissão', valor: (x: NfeImport) => x.data_emissao }, { titulo: 'Situação', valor: (x: NfeImport) => x.situacao }, { titulo: 'Número da NF-e', valor: (x: NfeImport) => x.numero }, { titulo: 'Série', valor: (x: NfeImport) => x.serie },
      { titulo: 'Valor da NF-e', valor: (x: NfeImport) => x.valor }, { titulo: 'Valor do ICMS', valor: (x: NfeImport) => x.valor_icms }, { titulo: 'Valor do PIS', valor: (x: NfeImport) => x.valor_pis }, { titulo: 'Valor do COFINS', valor: (x: NfeImport) => x.valor_cofins },
      { titulo: 'Natureza da Operação', valor: (x: NfeImport) => x.natureza, largura: 44 }, { titulo: 'Cliente', valor: (x: NfeImport) => x.cliente, largura: 40 }]),
    aba('S - Serviços', nfse.filter((n) => !n.data_cancelamento && !/cancel/i.test(n.situacao ?? '') && !/multas contratuais/i.test(n.categorias ?? '')), [{ titulo: 'Data Emissão', valor: (x: NfseLinha) => x.data_emissao }, { titulo: 'Situação', valor: (x: NfseLinha) => x.situacao }, { titulo: 'Número', valor: (x: NfseLinha) => x.numero },
      { titulo: 'Valor Total', valor: (x: NfseLinha) => x.valor_total }, { titulo: 'Valor ISS', valor: (x: NfseLinha) => x.valor_iss }, { titulo: 'Cliente', valor: (x: NfseLinha) => x.cliente, largura: 44 }, { titulo: 'Categorias', valor: (x: NfseLinha) => x.categorias, largura: 50 }]),
    aba('Canceladas', nfse.filter((n) => n.data_cancelamento || /cancel/i.test(n.situacao ?? '')), [{ titulo: 'Data Emissão', valor: (x: NfseLinha) => x.data_emissao }, { titulo: 'Tipo', valor: () => 'NFS-e' }, { titulo: 'Número', valor: (x: NfseLinha) => x.numero }, { titulo: 'Valor', valor: (x: NfseLinha) => x.valor_total },
      { titulo: 'Cliente', valor: (x: NfseLinha) => x.cliente, largura: 44 }, { titulo: 'Situação', valor: (x: NfseLinha) => x.situacao }, { titulo: 'Data Cancelamento', valor: (x: NfseLinha) => x.data_cancelamento }]),
  ]
}

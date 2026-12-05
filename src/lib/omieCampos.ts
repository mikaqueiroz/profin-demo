// Campos do modelo de contratos do Omie (v1.5.1) que o ProFin guarda como padrão da Prometa (omie_padroes) e como exceção por contrato (contratos.omie_extra) e por serviço (contrato_servicos.omie_extra).
// As chaves são as do banco; `coluna` é o começo do título da coluna na planilha do Omie. Na planilha vale: serviço > contrato > padrão.
export type NivelOmie = 'contrato' | 'servico'
export type TipoCampoOmie = 'texto' | 'sn' | 'numero' | 'lista'
export interface CampoOmie { key: string; coluna: string; rotulo: string; nivel: NivelOmie; tipo: TipoCampoOmie; opcoes?: string[]; grupo: string; dica?: string }

const SN = ['Sim', 'Não']
export const TIPOS_VENCIMENTO = ['Número de dias após faturar', 'Fixar dia do mês (1 a 31)']
export const PERIODOS_REFERENCIA = ['Mês do faturamento', 'Mês Anterior ao faturamento', 'Mês Posterior ao faturamento', 'Período Anterior ao faturamento', 'Período Posterior ao faturamento', 'Período Anterior específico', 'Número da Parcela', 'Período Posterior específico', 'Período Atual específico']
export const ACOES_PRODUTOS = ['Gerar Remessa Para o Cliente', 'Gerar Saídas do Estoque', 'Gerar Pedido de Venda']

export const CAMPOS_OMIE: CampoOmie[] = [
  { key: 'categoria', coluna: 'Categoria *', rotulo: 'Categoria', nivel: 'contrato', tipo: 'texto', grupo: 'Faturamento', dica: 'Nome exato no Omie (até 70)' },
  { key: 'conta_corrente', coluna: 'Conta Corrente', rotulo: 'Conta corrente', nivel: 'contrato', tipo: 'texto', grupo: 'Faturamento', dica: 'Nome exato no Omie (até 40)' },
  { key: 'tipo_vencimento', coluna: 'Tipo de Vencimento', rotulo: 'Tipo de vencimento', nivel: 'contrato', tipo: 'lista', opcoes: TIPOS_VENCIMENTO, grupo: 'Faturamento' },
  { key: 'dias_vencimento', coluna: 'Número de Dias / Dia do Mês', rotulo: 'Número de dias / dia do mês', nivel: 'contrato', tipo: 'numero', grupo: 'Faturamento' },
  { key: 'proximo_mes', coluna: 'Do Próximo Mês?', rotulo: 'Dia fixo do próximo mês', nivel: 'contrato', tipo: 'sn', opcoes: SN, grupo: 'Faturamento' },
  { key: 'antecipar', coluna: 'Antecipar?', rotulo: 'Antecipar sábados, domingos e feriados', nivel: 'contrato', tipo: 'sn', opcoes: SN, grupo: 'Faturamento' },
  { key: 'postergar', coluna: 'Postergar?', rotulo: 'Postergar sábados, domingos e feriados', nivel: 'contrato', tipo: 'sn', opcoes: SN, grupo: 'Faturamento' },
  { key: 'contato', coluna: 'Contato', rotulo: 'Contato do contrato', nivel: 'contrato', tipo: 'texto', grupo: 'Contrato' },
  { key: 'cidade_prestacao', coluna: 'Cidade de Prestação', rotulo: 'Cidade de prestação do serviço', nivel: 'contrato', tipo: 'texto', grupo: 'Contrato' },
  { key: 'codigo_obra', coluna: 'Código da Obra', rotulo: 'Código da obra', nivel: 'contrato', tipo: 'texto', grupo: 'Contrato' },
  { key: 'codigo_art', coluna: 'Código ART', rotulo: 'Código ART', nivel: 'contrato', tipo: 'texto', grupo: 'Contrato' },
  { key: 'dados_nf', coluna: 'Dados Adicionais para a Nota Fiscal', rotulo: 'Dados adicionais da nota fiscal', nivel: 'contrato', tipo: 'texto', grupo: 'Contrato', dica: 'Texto que sai na nota' },
  { key: 'add_periodo_ref', coluna: 'Adicionar Período de Referência?', rotulo: 'Adicionar período de referência', nivel: 'contrato', tipo: 'sn', opcoes: SN, grupo: 'Descrição da nota' },
  { key: 'periodo_ref', coluna: 'Período de Referência', rotulo: 'Período de referência', nivel: 'contrato', tipo: 'lista', opcoes: PERIODOS_REFERENCIA, grupo: 'Descrição da nota' },
  { key: 'dia_inicial', coluna: 'Dia Inicial', rotulo: 'Dia inicial', nivel: 'contrato', tipo: 'numero', grupo: 'Descrição da nota' },
  { key: 'dia_final', coluna: 'Dia Final', rotulo: 'Dia final', nivel: 'contrato', tipo: 'numero', grupo: 'Descrição da nota' },
  { key: 'add_numero_contrato', coluna: 'Adicionar Nº do Contrato?', rotulo: 'Nº do contrato na descrição dos serviços', nivel: 'contrato', tipo: 'sn', opcoes: SN, grupo: 'Descrição da nota' },
  { key: 'add_vencimento', coluna: 'Adicionar o Vencimento da Parcela?', rotulo: 'Vencimento da parcela na descrição dos serviços', nivel: 'contrato', tipo: 'sn', opcoes: SN, grupo: 'Descrição da nota' },
  { key: 'enviar_recibo', coluna: 'Enviar um Recibo', rotulo: 'Enviar recibo de prestação de serviço', nivel: 'contrato', tipo: 'sn', opcoes: SN, grupo: 'Envio ao cliente' },
  { key: 'enviar_link_nfse', coluna: 'Enviar o Link da NFS-e', rotulo: 'Enviar o link da NFS-e', nivel: 'contrato', tipo: 'sn', opcoes: SN, grupo: 'Envio ao cliente' },
  { key: 'enviar_boleto', coluna: 'Enviar também o Boleto', rotulo: 'Enviar também o boleto', nivel: 'contrato', tipo: 'sn', opcoes: SN, grupo: 'Envio ao cliente' },
  { key: 'enviar_link_cobranca', coluna: 'Enviar também o\nLink', rotulo: 'Enviar também o link de cobrança', nivel: 'contrato', tipo: 'sn', opcoes: SN, grupo: 'Envio ao cliente' },
  { key: 'enviar_pix', coluna: 'Enviar também o\nPix', rotulo: 'Enviar também o Pix de cobrança', nivel: 'contrato', tipo: 'sn', opcoes: SN, grupo: 'Envio ao cliente' },
  { key: 'emails', coluna: 'Utilizar os seguintes endereços', rotulo: 'E-mails do envio (separe por ;)', nivel: 'contrato', tipo: 'texto', grupo: 'Envio ao cliente', dica: 'Vazio = o e-mail da empresa' },
  { key: 'categoria_reembolso', coluna: 'Categoria para Reembolso', rotulo: 'Categoria para reembolso', nivel: 'contrato', tipo: 'texto', grupo: 'Reembolso e produtos' },
  { key: 'acao_produtos', coluna: 'Ação para os', rotulo: 'Ação para os produtos utilizados', nivel: 'contrato', tipo: 'lista', opcoes: ACOES_PRODUTOS, grupo: 'Reembolso e produtos' },
  { key: 'categoria_remessa', coluna: 'Categoria da Remessa', rotulo: 'Categoria da remessa dos produtos', nivel: 'contrato', tipo: 'texto', grupo: 'Reembolso e produtos' },
  // por serviço
  { key: 'tributacao', coluna: 'Tributação do Serviço', rotulo: 'Tributação do serviço', nivel: 'servico', tipo: 'texto', grupo: 'Serviço (fiscal)', dica: 'Como está no Omie (até 60)' },
  { key: 'cod_servico_municipal', coluna: 'Código do Serviço Municipal', rotulo: 'Código do serviço municipal', nivel: 'servico', tipo: 'texto', grupo: 'Serviço (fiscal)' },
  { key: 'cod_lc116', coluna: 'Código do Serviço LC116', rotulo: 'Código LC116', nivel: 'servico', tipo: 'texto', grupo: 'Serviço (fiscal)' },
  { key: 'nbs', coluna: 'Código NBS', rotulo: 'Código NBS', nivel: 'servico', tipo: 'texto', grupo: 'Serviço (fiscal)' },
  { key: 'categoria_item', coluna: 'Categoria do Item', rotulo: 'Categoria do item', nivel: 'servico', tipo: 'texto', grupo: 'Serviço (fiscal)' },
  { key: 'valor_deducoes', coluna: 'Valor das Deduções', rotulo: 'Deduções legais (R$)', nivel: 'servico', tipo: 'numero', grupo: 'Serviço (fiscal)' },
  { key: 'nao_gerar_cr', coluna: 'Não gerar conta a receber', rotulo: 'Não gerar conta a receber', nivel: 'servico', tipo: 'sn', opcoes: SN, grupo: 'Serviço (fiscal)' },
  ...(['ISS', 'PIS', 'COFINS', 'CSLL', 'IR', 'INSS'] as const).flatMap((t): CampoOmie[] => [
    { key: `aliq_${t.toLowerCase()}`, coluna: `% Alíquota do ${t}`, rotulo: `Alíquota do ${t} (%)`, nivel: 'servico', tipo: 'numero', grupo: 'Alíquotas e retenções' },
    { key: `reter_${t.toLowerCase()}`, coluna: `Reter ${t}`, rotulo: `Reter ${t}`, nivel: 'servico', tipo: 'sn', opcoes: SN, grupo: 'Alíquotas e retenções' },
  ]),
  { key: 'reducao_inss', coluna: '% Redução Base Cálc. INSS', rotulo: 'Redução da base do INSS (%)', nivel: 'servico', tipo: 'numero', grupo: 'Alíquotas e retenções' },
]

export type ValoresOmie = Record<string, unknown>
const vazio = (v: unknown) => v == null || String(v).trim() === ''

/**
 * Valor efetivo de um campo. Campos fiscais do serviço: exceção do serviço no contrato > padrão do serviço (SRV) > padrão geral. Campos do contrato: exceção do contrato > padrão geral.
 */
export function valorOmie(key: string, padroes: ValoresOmie, contrato: ValoresOmie | undefined, servico?: ValoresOmie, padraoSrv?: ValoresOmie): unknown {
  const c = CAMPOS_OMIE.find((x) => x.key === key)
  if (c?.nivel === 'servico') {
    if (servico && !vazio(servico[key])) return servico[key]
    if (padraoSrv && !vazio(padraoSrv[key])) return padraoSrv[key]
  }
  if (!vazio(contrato?.[key])) return contrato?.[key]
  return padroes[key]
}
/** De onde vem o valor efetivo, para mostrar na tela. */
export function origemOmie(key: string, padroes: ValoresOmie, contrato: ValoresOmie | undefined, servico?: ValoresOmie, padraoSrv?: ValoresOmie): 'servico' | 'padrao_servico' | 'contrato' | 'padrao' | null {
  const c = CAMPOS_OMIE.find((x) => x.key === key)
  if (c?.nivel === 'servico') {
    if (servico && !vazio(servico[key])) return 'servico'
    if (padraoSrv && !vazio(padraoSrv[key])) return 'padrao_servico'
  }
  if (!vazio(contrato?.[key])) return 'contrato'
  return vazio(padroes[key]) ? null : 'padrao'
}
export const camposDoNivel = (n: NivelOmie) => CAMPOS_OMIE.filter((c) => c.nivel === n)

import type { Role } from '@/data/types'

/** Espelha as políticas RLS (0006): a UI só esconde o que o banco já bloquearia. */
export const CAN = {
  cobrar: ['admin', 'analista', 'cx'],          // registrar contato, mover cartão no pipeline
  cartorio: ['admin', 'analista'],              // enviar a cartório, atualizar protesto
  excecoes: ['admin', 'analista'],              // justificar faturamento / renovação
  renovacao: ['admin', 'analista'],              // perfil, índices e etapas do Financeiro na renovação de contratos
  renovacaoCx: ['admin', 'analista', 'cx'],      // verificações de comunicação do CX
  concessoes: ['admin', 'analista', 'cx'],       // registrar pedidos de desconto/isenção, e-mails e reavaliação
  concessoesFin: ['admin', 'analista'],          // decidir fora da alçada, validar o registro no contrato, importar a planilha
  importar: ['admin', 'analista'],              // importações Omie, recálculo de score
  fechar: ['admin', 'analista'],                // fechamento mensal
  configurar: ['admin'],                        // parâmetros, usuários, auditoria
} as const satisfies Record<string, readonly Role[]>

export type Capability = keyof typeof CAN

export const can = (role: Role | undefined, cap: Capability): boolean => !!role && (CAN[cap] as readonly Role[]).includes(role)

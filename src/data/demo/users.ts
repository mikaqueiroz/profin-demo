import type { Role } from '../types'

export const DEMO_USERS: ReadonlyArray<{ id: string; email: string; nome: string; role: Role }> = [
  { id: '00000000-0000-0000-0000-0000000000a1', email: 'demo.admin@example.com', nome: 'Marina Alves (demo)', role: 'admin' },
  { id: '00000000-0000-0000-0000-0000000000a2', email: 'demo.analista@example.com', nome: 'Rafael Costa (demo)', role: 'analista' },
  { id: '00000000-0000-0000-0000-0000000000a3', email: 'demo.cx@example.com', nome: 'Juliana Prado (demo)', role: 'cx' },
  { id: '00000000-0000-0000-0000-0000000000a4', email: 'demo.gestao@example.com', nome: 'Diretoria (demo)', role: 'gestao' },
]

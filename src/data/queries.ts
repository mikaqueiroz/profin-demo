import { useQuery } from '@tanstack/react-query'
import * as api from './api'

// Dados mudam no máximo a cada importação (diária); 30 s evita refetch ao navegar entre telas.
const STALE = 30_000

export const useKpis = () => useQuery({ queryKey: ['kpis'], queryFn: api.getKpis, staleTime: STALE })
export const useKpisEm = (competencia: string, ativo: boolean) => useQuery({ queryKey: ['kpis-em', competencia], queryFn: () => api.getKpisEm(competencia), staleTime: STALE, enabled: ativo })
export const useFaixasAtraso = () => useQuery({ queryKey: ['faixas'], queryFn: api.getFaixasAtraso, staleTime: STALE })
export const useRegua = () => useQuery({ queryKey: ['regua'], queryFn: api.getReguaEtapas, staleTime: 300_000 })
export const usePipeline = () => useQuery({ queryKey: ['pipeline'], queryFn: api.getPipeline, staleTime: STALE })
export const useTitulosVencidos = () => useQuery({ queryKey: ['titulos-vencidos'], queryFn: api.getTitulosVencidos, staleTime: STALE })
export const useSnapshots = () => useQuery({ queryKey: ['snapshots'], queryFn: api.getSnapshots, staleTime: STALE })
export const useAssiduidade = (competencia: string) => useQuery({ queryKey: ['assiduidade', competencia], queryFn: () => api.getAssiduidade(competencia), staleTime: STALE })
export const useAssiduidadeOcorrencias = (competencia: string) => useQuery({ queryKey: ['assiduidade-ocorrencias', competencia], queryFn: () => api.getAssiduidadeOcorrencias(competencia), staleTime: STALE })
export const useRenovacoes = () => useQuery({ queryKey: ['renovacoes'], queryFn: api.getRenovacoes, staleTime: STALE })
export const useCartorio = () => useQuery({ queryKey: ['cartorio'], queryFn: api.getCartorio, staleTime: STALE })
export const useParametros = () => useQuery({ queryKey: ['parametros'], queryFn: api.getParametros, staleTime: STALE })
export const useUsuarios = () => useQuery({ queryKey: ['usuarios'], queryFn: api.getUsuarios, staleTime: STALE })
export const useImportacoes = () => useQuery({ queryKey: ['importacoes'], queryFn: api.getImportacoes, staleTime: 5_000 })
export const useAuditoria = () => useQuery({ queryKey: ['auditoria'], queryFn: api.getAuditoria, staleTime: 5_000 })
export const useCliente360 = (cnpj: string | null) =>
  useQuery({ queryKey: ['cliente', cnpj], queryFn: () => api.getCliente360(cnpj as string), enabled: !!cnpj, staleTime: 5_000 })
export const useSlaResumo = (dias = 90) => useQuery({ queryKey: ['sla-resumo', dias], queryFn: () => api.getSlaResumo(dias), staleTime: STALE })
export const useDistribuicaoScore = () => useQuery({ queryKey: ['score-dist'], queryFn: api.getDistribuicaoScore, staleTime: STALE })

export const useRenovacaoCiclos = () => useQuery({ queryKey: ['renovacao-ciclos'], queryFn: api.getRenovacaoCiclos, staleTime: STALE })
export const useRenovacaoEtapas = () => useQuery({ queryKey: ['renovacao-etapas'], queryFn: api.getRenovacaoEtapas, staleTime: 300_000 })
export const useRenovacaoResumo = (competencia: string) => useQuery({ queryKey: ['renovacao-resumo', competencia], queryFn: () => api.getRenovacaoResumo(competencia), staleTime: STALE })
export const useRenovacaoHorizontes = () => useQuery({ queryKey: ['renovacao-horizontes'], queryFn: api.getRenovacaoHorizontes, staleTime: STALE })
export const useIndices = () => useQuery({ queryKey: ['indices'], queryFn: api.getIndices, staleTime: STALE })
export const usePerfisRenovacao = () => useQuery({ queryKey: ['renovacao-perfis'], queryFn: api.getPerfisRenovacao, staleTime: STALE })
export const usePerfisDoCliente = (cnpj: string | null) =>
  useQuery({ queryKey: ['renovacao-perfis-cliente', cnpj], queryFn: () => api.getPerfisDoCliente(cnpj as string), enabled: !!cnpj, staleTime: 5_000 })
export const useEtapasFeitas = (contrato: string | null, competencia: string | null) =>
  useQuery({ queryKey: ['etapas-feitas', contrato, competencia], queryFn: () => api.getEtapasFeitas(contrato as string, competencia as string), enabled: !!contrato && !!competencia, staleTime: 5_000 })

// Marca até qual migration o manual foi revisado. O teste de conteúdo falha quando surge uma migration nova sem esta marca avançar:
// atualize as seções afetadas em secoes/*.ts (ou, se a migration não muda nada que o usuário veja, apenas avance o número).
export const MANUAL_ATE_MIGRACAO = 197

import { useState } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Check, Pencil, X } from 'lucide-react'
import { useAuth } from '@/auth/AuthProvider'
import { atualizarUsuario, salvarParametro } from '@/data/api'
import { useAuditoria, useParametros, useRegua, useUsuarios } from '@/data/queries'
import { definirAprovadorConcessao, useAprovadores, type NivelAprovador } from '@/data/concessoes'
import { ROLE_LABEL, type Parametro, type Role } from '@/data/types'
import { Badge, Button, Card, CardHeader, ErrorState, Input, PageHeader, Select, Spinner, td, th } from '@/components/ui'
import { useToast } from '@/components/Toast'
import { cn, dateBR } from '@/lib/format'

type Aba = 'parametros' | 'usuarios' | 'regua' | 'auditoria'
const GRUPOS: Record<string, string> = { carteira: 'Carteira do cliente', encargos: 'Encargos sobre título vencido', metas: 'Metas', assiduidade: 'Assiduidade', renovacao: 'Renovações', cobranca: 'Pipeline de cobrança', concessoes: 'Descontos e isenções (alçadas)', pdd: 'PDD (saldo de partida)', churn: 'Risco de churn por inadimplência', score: 'Score de risco (modelo)', faturamento: 'Faturamento (Resolver o mês e análise)', fechamento: 'Fechamento mensal', regua: 'Régua de cobrança', contratos: 'Contratos', previsao: 'Previsão' }

export default function Configuracoes() {
  const [aba, setAba] = useState<Aba>('parametros')
  return (
    <div>
      <PageHeader title="Configurações" subtitle="Parâmetros das regras, usuários e trilha de auditoria. Somente administradores." />
      <div className="mb-4 flex gap-1 border-b border-ink-100" role="tablist">
        {([['parametros', 'Parâmetros'], ['usuarios', 'Usuários e perfis'], ['regua', 'Régua de cobrança'], ['auditoria', 'Auditoria']] as const).map(([k, l]) => (
          <button key={k} role="tab" aria-selected={aba === k} onClick={() => setAba(k)}
            className={cn('-mb-px border-b-2 px-4 py-2 text-sm font-medium', aba === k ? 'border-brand-600 text-brand-700' : 'border-transparent text-ink-500 hover:text-ink-900')}>{l}</button>
        ))}
      </div>
      {aba === 'parametros' && <Parametros />}
      {aba === 'usuarios' && <Usuarios />}
      {aba === 'regua' && <Regua />}
      {aba === 'auditoria' && <Auditoria />}
    </div>
  )
}

function Parametros() {
  const { data, isLoading, error, refetch } = useParametros()
  const qc = useQueryClient()
  const toast = useToast()
  const [editando, setEditando] = useState<string | null>(null)
  const [valor, setValor] = useState('')
  const mut = useMutation({
    mutationFn: (p: Parametro) => salvarParametro(p.chave, Number(valor.replace(',', '.')), p.descricao, p.grupo),
    onSuccess: () => { void qc.invalidateQueries(); toast('Parâmetro atualizado (nova versão a partir de hoje)'); setEditando(null) },
    onError: (e) => toast(e instanceof Error ? e.message : 'Falha ao salvar', 'error'),
  })
  if (isLoading) return <Spinner />
  if (error) return <ErrorState error={error} retry={() => void refetch()} />
  const porGrupo = Object.entries(GRUPOS).map(([g, nome]) => [nome, (data ?? []).filter((p) => p.grupo === g)] as const).filter(([, l]) => l.length)

  return (
    <div className="space-y-4">
      <p className="rounded-lg bg-orange-100 px-4 py-2.5 text-[13px] text-orange-800">Alterar um parâmetro cria uma <b>nova versão com vigência a partir de hoje</b>; a anterior fica no histórico. Valide encargos com o Jurídico antes de publicar.</p>
      {porGrupo.map(([nome, lista]) => (
        <Card key={nome}>
          <CardHeader title={nome} />
          <table className="mt-2 w-full text-[13px]">
            <tbody>
              {lista.map((p) => (
                <tr key={p.chave} className="border-t border-ink-100">
                  <td className={cn(td, 'pl-5')}><div className="font-medium">{p.descricao ?? p.chave}</div><div className="text-[12px] text-ink-500">{p.chave} · vigente desde {dateBR(p.vigente_desde)}</div></td>
                  <td className={cn(td, 'w-48 text-right')}>
                    {editando === p.chave ? (
                      <div className="flex items-center justify-end gap-1">
                        <Input autoFocus value={valor} onChange={(e) => setValor(e.target.value)} inputMode="decimal" className="h-8 w-28 text-right" aria-label={`Novo valor de ${p.chave}`}
                          onKeyDown={(e) => { if (e.key === 'Enter') mut.mutate(p); if (e.key === 'Escape') setEditando(null) }} />
                        <Button size="sm" variant="primary" loading={mut.isPending} onClick={() => mut.mutate(p)} aria-label="Salvar"><Check className="size-4" /></Button>
                        <Button size="sm" variant="ghost" onClick={() => setEditando(null)} aria-label="Cancelar"><X className="size-4" /></Button>
                      </div>
                    ) : <span className="tabular font-medium">{String(p.valor).replace('.', ',')}</span>}
                  </td>
                  <td className={cn(td, 'w-16 pr-4 text-right')}>{editando !== p.chave && <Button size="sm" variant="ghost" aria-label={`Editar ${p.chave}`} onClick={() => { setEditando(p.chave); setValor(String(p.valor)) }}><Pencil className="size-4" /></Button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ))}
    </div>
  )
}

function Usuarios() {
  const { data, isLoading, error, refetch } = useUsuarios()
  const { profile } = useAuth()
  const qc = useQueryClient()
  const toast = useToast()
  const aprovadores = useAprovadores()
  const nivelDe = (id: string) => (aprovadores.data ?? []).find((a) => a.user_id === id)?.nivel ?? ''
  const mutNivel = useMutation({
    mutationFn: (v: { id: string; nivel: NivelAprovador | '' }) => definirAprovadorConcessao(v.id, v.nivel),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['aprovadores'] }); toast('Aprovador de concessões atualizado') },
    onError: (e) => toast(e instanceof Error ? e.message : 'Falha ao atualizar', 'error'),
  })
  const mut = useMutation({
    mutationFn: (v: { id: string; role?: Role; ativo?: boolean }) => atualizarUsuario(v.id, { role: v.role, ativo: v.ativo }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['usuarios'] }); toast('Usuário atualizado') },
    onError: (e) => toast(e instanceof Error ? e.message : 'Falha ao atualizar', 'error'),
  })
  if (isLoading) return <Spinner />
  if (error) return <ErrorState error={error} retry={() => void refetch()} />
  return (
    <Card>
      <CardHeader title="Usuários" subtitle="Quem entra com uma conta do domínio da empresa é criado como Gestão (somente leitura) até um administrador definir o perfil. A coluna “Aprova concessões” liga o login ao Financeiro ou à Diretoria nas aprovações de descontos e isenções (o administrador conta como Financeiro)." />
      <table className="mt-2 w-full text-[13px]">
        <thead><tr className="border-b border-ink-100"><th className={cn(th, 'pl-5')}>Nome</th><th className={th}>E-mail</th><th className={th}>Perfil</th><th className={th} title="Quem decide e finaliza descontos e isenções. O Financeiro aprova e finaliza; a Diretoria aprova a dupla aprovação.">Aprova concessões</th><th className={th}>Situação</th></tr></thead>
        <tbody>
          {(data ?? []).map((u) => (
            <tr key={u.id} className="border-b border-ink-100 last:border-0">
              <td className={cn(td, 'pl-5 font-medium')}>{u.nome ?? '—'}{u.id === profile?.id && <Badge className="ml-2" tone="brand">você</Badge>}</td>
              <td className={td}>{u.email}</td>
              <td className={td}>
                <Select value={u.role} disabled={u.id === profile?.id || mut.isPending} onChange={(e) => mut.mutate({ id: u.id, role: e.target.value as Role })} className="h-8 w-52" aria-label={`Perfil de ${u.email}`}>
                  {(Object.keys(ROLE_LABEL) as Role[]).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
                </Select>
              </td>
              <td className={td}>
                <Select value={nivelDe(u.id)} disabled={mutNivel.isPending || !u.ativo} onChange={(e) => mutNivel.mutate({ id: u.id, nivel: e.target.value as NivelAprovador | '' })} className="h-8 w-40" aria-label={`Aprova concessões: ${u.email}`}>
                  <option value="">Não aprova</option><option value="financeiro">Financeiro</option><option value="diretoria">Diretoria</option>
                </Select>
              </td>
              <td className={td}>
                <Button size="sm" variant={u.ativo ? 'secondary' : 'primary'} disabled={u.id === profile?.id || mut.isPending} onClick={() => mut.mutate({ id: u.id, ativo: !u.ativo })}>{u.ativo ? 'Desativar' : 'Reativar'}</Button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  )
}

function Regua() {
  const { data, isLoading } = useRegua()
  if (isLoading) return <Spinner />
  return (
    <Card>
      <CardHeader title="Etapas da régua de cobrança" subtitle="Pelo maior atraso do cliente. PDD (180 dias) e viabilidade judicial (300 dias) são marcos, não faixas — decisão a confirmar com a coordenação." />
      <table className="mt-2 w-full text-[13px]">
        <thead><tr className="border-b border-ink-100"><th className={cn(th, 'pl-5')}>Etapa</th><th className={th}>Faixa</th><th className={th}>Ação</th></tr></thead>
        <tbody>
          {(data ?? []).map((e) => (
            <tr key={e.id} className="border-b border-ink-100 last:border-0">
              <td className={cn(td, 'pl-5 font-medium')}><span className="mr-2 inline-block size-2 rounded-full" style={{ background: e.cor }} aria-hidden />{e.nome}</td>
              <td className={cn(td, 'tabular')}>{e.dias_max ? `${e.dias_min} a ${e.dias_max} dias` : `${e.dias_min}+ dias`}</td>
              <td className={td}>{e.acao}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  )
}

function Auditoria() {
  const { data, isLoading, error, refetch } = useAuditoria()
  const { data: usuarios } = useUsuarios()
  if (isLoading) return <Spinner />
  if (error) return <ErrorState error={error} retry={() => void refetch()} />
  const nome = (id: string | null) => (usuarios ?? []).find((u) => u.id === id)?.nome ?? (id ? id.slice(0, 8) : 'sistema')
  return (
    <Card>
      <CardHeader title="Trilha de auditoria" subtitle="Últimas 150 alterações em exceções, cartório, parâmetros, casos de cobrança, perfis e fechamentos." />
      <div className="overflow-x-auto">
        <table className="mt-2 w-full text-[13px]">
          <thead><tr className="border-b border-ink-100"><th className={cn(th, 'pl-5')}>Quando</th><th className={th}>Quem</th><th className={th}>Tabela</th><th className={th}>Registro</th><th className={th}>Ação</th><th className={th}>Depois</th></tr></thead>
          <tbody>
            {(data ?? []).map((a) => (
              <tr key={a.id} className="border-b border-ink-100 align-top last:border-0">
                <td className={cn(td, 'tabular pl-5')}>{dateBR(a.em)} {new Date(a.em).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}</td>
                <td className={td}>{nome(a.usuario)}</td><td className={td}>{a.tabela}</td><td className={td}>{a.registro}</td><td className={td}><Badge>{a.acao}</Badge></td>
                <td className={cn(td, 'max-w-96 truncate font-mono text-[11px] text-ink-600')} title={JSON.stringify({ antes: a.antes, depois: a.depois }, null, 1)}>{a.depois ? JSON.stringify(a.depois) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  )
}

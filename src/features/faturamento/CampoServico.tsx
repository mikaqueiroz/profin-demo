import { useMemo, useState } from 'react'
import { useCatalogoServicosBanco } from '@/data/faturamentoCalc'
import { Field, Input } from '@/components/ui'
import { Combobox } from '@/components/Combobox'
import { catalogoEmbutido } from '@/lib/faturamentoXlsx'

export interface ServicoCatalogo { codigo: string; nome: string }

/** Catálogo de serviços (código SRV ↔ nome): o que o cadastro já usa, completado pela tabela embutida. */
export function useCatalogoServicos(): ServicoCatalogo[] {
  const usados = useCatalogoServicosBanco().data
  return useMemo(() => {
    const m = new Map<string, string>()
    for (const i of usados ?? []) if (i.codigo_produto && i.produto && !m.has(i.codigo_produto)) m.set(i.codigo_produto, i.produto)
    for (const [c, n] of catalogoEmbutido()) if (!m.has(c)) m.set(c, n)
    return [...m.entries()].map(([codigo, nome]) => ({ codigo, nome })).sort((a, b) => a.codigo.localeCompare(b.codigo))
  }, [usados])
}

/**
 * Serviço e código (SRV) num campo só: uma lista com busca que mostra “SRV00008 · Nome do serviço”.
 * Escolher (ou buscar por código ou por parte do nome) preenche os dois ao mesmo tempo, então nunca ficam desencontrados.
 * “Serviço fora do catálogo” abre os campos de texto (código e nome) para um serviço que ainda não está na lista.
 * Com `disabled` (o serviço já está definido, como em “Serviços a completar”) o campo só mostra o serviço, sem as opções de troca.
 */
export function CampoServico({ codigo, nome, onChange, catalogo, disabled }: { codigo: string; nome: string; onChange: (codigo: string, nome: string) => void; catalogo: ServicoCatalogo[]; disabled?: boolean }) {
  const cod = codigo.trim().toUpperCase()
  const doCatalogo = catalogo.find((x) => x.codigo === cod)
  const [livre, setLivre] = useState(() => !!cod && !doCatalogo)
  const itens = useMemo(() => catalogo.map((x) => ({ valor: x.codigo, rotulo: x.codigo, detalhe: x.nome })), [catalogo])
  if (disabled) {
    return (
      <div className="sm:col-span-full">
        <Field label="Serviço" hint="Serviço já definido: aqui você só completa os valores dele.">
          <Input value={doCatalogo ? `${doCatalogo.codigo} · ${doCatalogo.nome}` : [codigo, nome].filter(Boolean).join(' · ')} disabled readOnly aria-label="Serviço" />
        </Field>
      </div>
    )
  }
  if (livre) {
    return (
      <>
        <Field label="Serviço (SRV)" hint="Serviço fora do catálogo."><Input value={codigo} onChange={(e) => onChange(e.target.value, nome)} placeholder="SRV00001" /></Field>
        <div className="sm:col-span-2">
          <Field label="Nome do serviço" hint={<button type="button" className="font-medium text-brand-700 hover:underline" onClick={() => { setLivre(false); const x = catalogo.find((y) => y.codigo === cod); onChange(x?.codigo ?? '', x?.nome ?? '') }}>Voltar para a lista</button>}>
            <Input value={nome} onChange={(e) => onChange(codigo, e.target.value)} />
          </Field>
        </div>
      </>
    )
  }
  return (
    <div className="sm:col-span-full">
      <Field label="Serviço" hint={<>{doCatalogo ? 'Escolhido. Clique para trocar.' : 'Clique e escolha, ou digite o código (SRV) ou parte do nome.'}{' · '}<button type="button" className="font-medium text-brand-700 hover:underline" onClick={() => setLivre(true)}>Serviço fora do catálogo</button></>}>
        <Combobox itens={itens} valor={doCatalogo?.codigo ?? ''} placeholder="Clique para escolher o serviço…" ariaLabel="Serviço (código e nome ligados)" vazio="Nenhum serviço"
          onChange={(v, item) => onChange(v, item?.detalhe ?? '')} />
      </Field>
    </div>
  )
}

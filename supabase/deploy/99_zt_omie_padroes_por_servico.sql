-- ProFin — atualização 0147 (Padrões do Omie por serviço: implantação e outros serviços com dados fiscais diferentes). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0147 — Padrões do Omie por SERVIÇO (código SRV).
-- A implantação (SRV00010) e outros serviços têm dados fiscais diferentes do padrão da Prometa (código do serviço municipal, LC116, tributação, alíquotas e retenções).
-- omie_padroes_servico guarda, por código de serviço, só o que muda em relação ao padrão geral (omie_padroes). Na planilha do Omie, para os campos fiscais do serviço, vale:
--   exceção do serviço no contrato (contrato_servico_omie) > padrão do serviço (esta tabela) > padrão geral.
-- Pode ser rodado de novo sem erro.

create table if not exists public.omie_padroes_servico (
  codigo_produto text primary key,
  extra          jsonb not null default '{}'::jsonb,
  updated_at     timestamptz not null default now(),
  updated_by     uuid default auth.uid()
);
alter table public.omie_padroes_servico enable row level security;
drop policy if exists omie_padroes_servico_select on public.omie_padroes_servico;
create policy omie_padroes_servico_select on public.omie_padroes_servico for select to authenticated using ((select public.is_member()));
grant select on public.omie_padroes_servico to authenticated;

-- grava (mescla) o padrão do serviço; vazio apaga a chave e, sem nenhuma, a linha some
create or replace function public.omie_padrao_servico_salvar(p_codigo_produto text, p jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_cod text := upper(trim(coalesce(p_codigo_produto, ''))); r jsonb;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para alterar os padrões do Omie.' using errcode = '42501'; end if;
  if v_cod !~ '^[A-Z0-9-]{3,20}$' then raise exception 'Informe o código do serviço (ex.: SRV00010).'; end if;
  insert into public.omie_padroes_servico (codigo_produto, extra) values (v_cod, public._omie_mescla('{}'::jsonb, p))
  on conflict (codigo_produto) do update set extra = public._omie_mescla(public.omie_padroes_servico.extra, p), updated_at = now(), updated_by = auth.uid()
  returning extra into r;
  if r = '{}'::jsonb then delete from public.omie_padroes_servico where codigo_produto = v_cod; end if;
  return r;
end $$;

grant execute on function public.omie_padrao_servico_salvar(text, jsonb) to authenticated;

notify pgrst, 'reload schema';
select public.registrar_versao(147, 'omie_padroes_por_servico');

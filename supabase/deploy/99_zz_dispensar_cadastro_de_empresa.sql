-- ProFin — atualização 0153 (Dispensar o cadastro de empresa: sem contrato, uso interno). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0153 — Dispensar o cadastro de uma empresa (ex.: empresa sem contrato, login de uso interno).
-- A fila “Resolver pendências” lista as empresas com dados que o Omie exige e ainda faltam. Nem toda empresa precisa ser cadastrada no Omie (cliente que só tem título, sem contrato; conta de uso interno, teste…).
--   • clientes.cadastro_dispensado_em / cadastro_dispensado_motivo: a empresa sai da fila (continua no sistema e pode ser retomada);
--   • cliente_cadastro_dispensar(cnpj, motivo) e cliente_cadastro_retomar(cnpj): um a um;
--   • clientes_cadastro_dispensar_sem_contrato(): dispensa de uma vez as empresas com pendência e SEM nenhum contrato (devolve quantas);
--   • fn_empresas_omie_pendencias() passa a devolver também quantos contratos a empresa tem e se está dispensada.
-- Motivos aceitos: Sem contrato, Uso interno, Cliente encerrado, Outro. Pode ser rodado de novo sem erro.

alter table public.clientes add column if not exists cadastro_dispensado_em timestamptz, add column if not exists cadastro_dispensado_motivo text;
alter table public.clientes drop constraint if exists clientes_cadastro_dispensado_check;
alter table public.clientes add constraint clientes_cadastro_dispensado_check check (cadastro_dispensado_em is null or cadastro_dispensado_motivo in ('Sem contrato', 'Uso interno', 'Cliente encerrado', 'Outro'));

create or replace function public.cliente_cadastro_dispensar(p_cnpj text, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para dispensar o cadastro da empresa.' using errcode = '42501'; end if;
  if p_motivo is null or p_motivo not in ('Sem contrato', 'Uso interno', 'Cliente encerrado', 'Outro') then raise exception 'Escolha o motivo: Sem contrato, Uso interno, Cliente encerrado ou Outro.'; end if;
  update public.clientes set cadastro_dispensado_em = now(), cadastro_dispensado_motivo = p_motivo where cnpj = regexp_replace(coalesce(p_cnpj, ''), '\D', '', 'g');
  if not found then raise exception 'Empresa % não encontrada.', p_cnpj; end if;
end $$;

create or replace function public.cliente_cadastro_retomar(p_cnpj text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para retomar o cadastro da empresa.' using errcode = '42501'; end if;
  update public.clientes set cadastro_dispensado_em = null, cadastro_dispensado_motivo = null where cnpj = regexp_replace(coalesce(p_cnpj, ''), '\D', '', 'g');
  if not found then raise exception 'Empresa % não encontrada.', p_cnpj; end if;
end $$;

-- empresas com dado obrigatório do Omie faltando, sem nenhum contrato e ainda não dispensadas
create or replace function public.clientes_cadastro_dispensar_sem_contrato() returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para dispensar o cadastro das empresas.' using errcode = '42501'; end if;
  update public.clientes c set cadastro_dispensado_em = now(), cadastro_dispensado_motivo = 'Sem contrato'
   where c.cadastro_dispensado_em is null and not exists (select 1 from public.contratos k where k.cnpj = c.cnpj)
     and (nullif(trim(c.endereco), '') is null or nullif(trim(c.numero), '') is null or nullif(trim(c.bairro), '') is null or nullif(trim(c.cidade), '') is null
          or c.estado is null or c.cep is null or nullif(trim(c.email), '') is null);
  get diagnostics n = row_count;
  return n;
end $$;

drop function if exists public.fn_empresas_omie_pendencias();
create function public.fn_empresas_omie_pendencias()
returns table (cnpj text, razao_social text, nome_fantasia text, faltando text[], longos text[], contratos int, dispensada boolean, dispensa_motivo text)
language sql stable as $$
  select c.cnpj, c.razao_social, c.nome_fantasia,
         array_remove(array[
           case when nullif(trim(c.endereco), '') is null then 'Endereço' end, case when nullif(trim(c.numero), '') is null then 'Número' end, case when nullif(trim(c.bairro), '') is null then 'Bairro' end,
           case when nullif(trim(c.cidade), '') is null then 'Cidade' end, case when c.estado is null then 'Estado' end, case when c.cep is null then 'CEP' end, case when nullif(trim(c.email), '') is null then 'E-mail' end], null),
         array_remove(array[
           case when length(c.razao_social) > 60 then 'Razão social (máx. 60)' end, case when length(c.nome_fantasia) > 100 then 'Nome fantasia (máx. 100)' end,
           case when length(c.endereco) > 60 then 'Endereço (máx. 60)' end, case when length(c.bairro) > 60 then 'Bairro (máx. 60)' end, case when length(c.cidade) > 40 then 'Cidade (máx. 40)' end], null),
         (select count(*)::int from public.contratos k where k.cnpj = c.cnpj),
         c.cadastro_dispensado_em is not null, c.cadastro_dispensado_motivo
    from public.clientes c
   order by c.razao_social
$$;

grant execute on function public.cliente_cadastro_dispensar(text, text), public.cliente_cadastro_retomar(text), public.clientes_cadastro_dispensar_sem_contrato(), public.fn_empresas_omie_pendencias() to authenticated;

notify pgrst, 'reload schema';
select public.registrar_versao(153, 'dispensar_cadastro_de_empresa');

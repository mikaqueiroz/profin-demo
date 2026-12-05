-- ProFin — atualização 0122 (motivo da base de inadimplência editável). Para bancos que JÁ rodaram 0121. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0122 — Editar o motivo da inadimplência na Base de inadimplência.
-- O motivo de cada contrato vinha só do último contato de cobrança (e, no mês fechado, da foto gravada); não dava para corrigir na lista.
--   • base_inadimplencia_motivos: motivo escolhido à mão para o contrato (ou cliente sem contrato) NO MÊS em andamento; vale no lugar do motivo do contato e vai para a foto no fechamento;
--   • fn_base_inadimplencia_atual: usa o motivo escolhido à mão, quando existe;
--   • base_inadimplencia_motivo_definir(competência, cnpj, contrato, motivo): mês em andamento grava o motivo à mão; mês fechado corrige a linha da foto (motivo vazio apaga o motivo à mão no mês em andamento e deixa a linha “sem motivo” no mês fechado).
-- A Reversão (motivos do atraso por mês) soma a partir da mesma base e acompanha a correção. Quem edita: administrador e analista. Pode ser rodado de novo sem erro.

create table if not exists public.base_inadimplencia_motivos (
  competencia     date not null check (competencia = date_trunc('month', competencia)::date),
  cnpj            text not null,
  numero_contrato text not null default '',
  motivo          text not null check (length(trim(motivo)) between 2 and 120),
  updated_by      uuid default auth.uid(),
  updated_at      timestamptz not null default now(),
  primary key (competencia, cnpj, numero_contrato)
);
alter table public.base_inadimplencia_motivos enable row level security;
drop policy if exists base_inad_motivos_ler on public.base_inadimplencia_motivos;
create policy base_inad_motivos_ler on public.base_inadimplencia_motivos for select to authenticated using (true);
grant select on public.base_inadimplencia_motivos to authenticated;

create or replace function public.fn_base_inadimplencia_atual()
returns table (numero_contrato text, situacao_contrato text, cnpj text, cliente text, data_contrato date, quarter text, carteira text,
               meses_assinatura int, valor_vencido numeric, qtd_vencidos int, qtd_faturado_aberto int, qtd_faturado_total int,
               media_atraso_dias numeric, motivo text)
language sql stable as $$
  with v as (
    select t.cnpj, t.numero_contrato, sum(t.valor_a_receber) as valor, count(*)::int as qtd, avg(t.dias_vencidos)::numeric as atraso
      from public.vw_titulos t where t.vencido group by t.cnpj, t.numero_contrato
  ), fat as (
    select t.cnpj, t.numero_contrato,
           count(*) filter (where t.em_aberto)::int as aberto, count(*) filter (where not t.cancelado)::int as total
      from public.vw_titulos t group by t.cnpj, t.numero_contrato
  )
  select v.numero_contrato, k.situacao, v.cnpj, r.nome, k.vigencia_inicial,
         case when k.vigencia_inicial is not null then 'Q' || extract(quarter from k.vigencia_inicial)::int || '/' || extract(year from k.vigencia_inicial)::int end,
         r.carteira,
         case when k.vigencia_inicial is not null then (extract(year from age(public.hoje(), k.vigencia_inicial)) * 12 + extract(month from age(public.hoje(), k.vigencia_inicial)))::int end,
         round(v.valor, 2), v.qtd, f.aberto, f.total, round(v.atraso, 2),
         coalesce(public.fn_motivo_padrao(m.motivo), public.fn_motivo_padrao(p.motivo))
    from v
    join public.vw_clientes_resumo r on r.cnpj = v.cnpj
    left join public.contratos k on k.numero = v.numero_contrato
    left join fat f on f.cnpj = v.cnpj and f.numero_contrato is not distinct from v.numero_contrato
    left join public.vw_pipeline_clientes p on p.cnpj = v.cnpj
    left join public.base_inadimplencia_motivos m on m.competencia = date_trunc('month', public.hoje())::date and m.cnpj = v.cnpj and m.numero_contrato = coalesce(v.numero_contrato, '')
   order by v.valor desc
$$;

create or replace function public.base_inadimplencia_motivo_definir(p_competencia date, p_cnpj text, p_numero_contrato text, p_motivo text) returns int
language plpgsql security definer set search_path = public as $$
declare
  v_ini date := date_trunc('month', p_competencia)::date;
  v_mot text := nullif(trim(coalesce(p_motivo, '')), '');
  n int := 0;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para editar o motivo da inadimplência.' using errcode = '42501'; end if;
  if v_mot is not null and length(v_mot) > 120 then raise exception 'O motivo pode ter no máximo 120 caracteres.'; end if;
  v_mot := public.fn_motivo_padrao(v_mot);
  if exists (select 1 from public.fechamento_inadimplentes f where f.competencia = v_ini) then
    update public.fechamento_inadimplentes f set motivo = v_mot
     where f.competencia = v_ini and f.cnpj = p_cnpj and f.numero_contrato is not distinct from nullif(p_numero_contrato, '');
    get diagnostics n = row_count;
    if n = 0 then raise exception 'Não encontrei essa linha na base de %.', to_char(v_ini, 'MM/YYYY'); end if;
    return n;
  end if;
  if v_ini <> date_trunc('month', public.hoje())::date then raise exception 'Só dá para editar o motivo do mês em andamento ou de um mês já fechado.'; end if;
  if v_mot is null then
    delete from public.base_inadimplencia_motivos where competencia = v_ini and cnpj = p_cnpj and numero_contrato = coalesce(p_numero_contrato, '');
  else
    insert into public.base_inadimplencia_motivos (competencia, cnpj, numero_contrato, motivo) values (v_ini, p_cnpj, coalesce(p_numero_contrato, ''), v_mot)
    on conflict (competencia, cnpj, numero_contrato) do update set motivo = excluded.motivo, updated_by = auth.uid(), updated_at = now();
  end if;
  return 1;
end $$;

grant execute on function public.base_inadimplencia_motivo_definir(date, text, text, text) to authenticated;

notify pgrst, 'reload schema';
select public.registrar_versao(122, 'motivo_da_base_de_inadimplencia_editavel');

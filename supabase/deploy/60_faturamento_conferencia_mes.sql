-- ProFin — atualização 0060 (faturamento: início e conclusão da conferência de cada mês). Para bancos que JÁ rodaram 0059. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0060 — Faturamento: marcar o INÍCIO (e a conclusão) da conferência de cada mês.
-- fat_conferencia guarda, por competência, quando a conferência foi iniciada e por quem, e quando foi concluída. A tela mostra o aviso no topo do Cálculo do faturamento.
--   fat_conferencia_iniciar   marca o início (idempotente: não troca quem iniciou nem a data se já estiver iniciada; reabre se estava concluída)
--   fat_conferencia_concluir  marca a conclusão (exige conferência iniciada)
--   fat_conferencia_reabrir   volta a conferência concluída para em andamento
-- Pode ser rodado de novo sem erro.

create table if not exists public.fat_conferencia (
  competencia        date primary key,
  iniciada_em        timestamptz,
  iniciada_por       uuid,
  iniciada_por_nome  text,
  concluida_em       timestamptz,
  concluida_por_nome text,
  nota               text
);
alter table public.fat_conferencia enable row level security;
drop policy if exists fat_conferencia_select on public.fat_conferencia;
create policy fat_conferencia_select on public.fat_conferencia for select to authenticated using ((select public.is_member()));
drop trigger if exists trg_audit_fat_conferencia on public.fat_conferencia;
create trigger trg_audit_fat_conferencia after insert or update or delete on public.fat_conferencia for each row execute function public.audit_trigger('competencia');

create or replace function public.fat_conferencia_iniciar(p_competencia date, p_nota text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_comp date := date_trunc('month', p_competencia)::date; v_nome text;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para iniciar a conferência do faturamento.' using errcode = '42501'; end if;
  select coalesce(nome, email) into v_nome from public.profiles where id = auth.uid();
  insert into public.fat_conferencia (competencia, iniciada_em, iniciada_por, iniciada_por_nome, nota)
  values (v_comp, now(), auth.uid(), v_nome, nullif(trim(coalesce(p_nota, '')), ''))
  on conflict (competencia) do update set
    iniciada_em = coalesce(public.fat_conferencia.iniciada_em, now()),
    iniciada_por = case when public.fat_conferencia.iniciada_em is null then auth.uid() else public.fat_conferencia.iniciada_por end,
    iniciada_por_nome = case when public.fat_conferencia.iniciada_em is null then v_nome else public.fat_conferencia.iniciada_por_nome end,
    concluida_em = null, concluida_por_nome = null,
    nota = coalesce(nullif(trim(coalesce(p_nota, '')), ''), public.fat_conferencia.nota);
end $$;

create or replace function public.fat_conferencia_concluir(p_competencia date) returns void
language plpgsql security definer set search_path = public as $$
declare v_comp date := date_trunc('month', p_competencia)::date; v_nome text;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para concluir a conferência do faturamento.' using errcode = '42501'; end if;
  if not exists (select 1 from public.fat_conferencia where competencia = v_comp and iniciada_em is not null) then raise exception 'Inicie a conferência de % antes de concluir.', to_char(v_comp, 'MM/YYYY'); end if;
  select coalesce(nome, email) into v_nome from public.profiles where id = auth.uid();
  update public.fat_conferencia set concluida_em = now(), concluida_por_nome = v_nome where competencia = v_comp;
end $$;

create or replace function public.fat_conferencia_reabrir(p_competencia date) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para reabrir a conferência do faturamento.' using errcode = '42501'; end if;
  update public.fat_conferencia set concluida_em = null, concluida_por_nome = null where competencia = date_trunc('month', p_competencia)::date;
end $$;

revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;
revoke execute on function public.fat_itens_historico_trg() from authenticated;
revoke execute on function public.fat_itens_contrato_padrao_trg() from authenticated;
revoke execute on function public.casos_titulos_trg() from authenticated;

notify pgrst, 'reload schema';

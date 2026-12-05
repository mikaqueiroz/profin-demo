-- ProFin — atualização 0067 (faturamento: o tipo no Omie é do contrato; excluir serviços). Para bancos que JÁ rodaram 0066. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0067 — Faturamento: o tipo no Omie (Constante · Variavel · Pre Nota · Validação · Projeto 30-) é do CONTRATO, não da unidade; e excluir serviços.
--  1) fat_contrato_projeto guarda o tipo de cada contrato. Um gatilho em fat_itens faz o item SEMPRE assumir o tipo do contrato (inclusive na importação da BASE e quando o item
--     muda de contrato); o primeiro item de um contrato novo define o tipo. fat_contrato_projeto_definir troca o tipo do contrato e de todos os seus itens (com histórico).
--     A carga inicial vem do tipo mais frequente dos itens de cada contrato (nos dados de novembro todos os 626 contratos já tinham um tipo só).
--  2) fat_itens_excluir apaga itens (um serviço inteiro do contrato, ou um item) guardando a linha inteira em fat_itens_removidos (dá para restaurar). Item que COBROU no mês anterior ao
--     último ciclo calculado não some: vira INATIVO, para a conferência continuar mostrando que “deixou de cobrar”; sai na limpeza depois do ciclo.
-- Pode ser rodado de novo sem erro.

create table if not exists public.fat_contrato_projeto (
  contrato     text primary key,
  projeto_omie text not null,
  atualizado_em timestamptz not null default now(),
  atualizado_por uuid
);
alter table public.fat_contrato_projeto enable row level security;
drop policy if exists fat_contrato_projeto_select on public.fat_contrato_projeto;
create policy fat_contrato_projeto_select on public.fat_contrato_projeto for select to authenticated using ((select public.is_member()));

create or replace function public.fat_projeto_valido(p text) returns boolean language sql immutable as $$
  select p in ('Constante', 'Variavel', 'Pre Nota', 'Validação', 'Projeto 30-')
$$;

-- carga inicial: o tipo mais frequente dos itens de cada contrato
insert into public.fat_contrato_projeto (contrato, projeto_omie)
select i.contrato, mode() within group (order by i.projeto_omie)
  from public.fat_itens i
 where i.contrato is not null and public.fat_projeto_valido(i.projeto_omie)
 group by i.contrato
on conflict (contrato) do nothing;

-- o item assume o tipo do contrato
create or replace function public.fat_itens_projeto_contrato_trg() returns trigger
language plpgsql security definer set search_path = public as $$
declare v text;
begin
  if new.contrato is not null then
    select p.projeto_omie into v from public.fat_contrato_projeto p where p.contrato = new.contrato;
    if found then new.projeto_omie := v;
    elsif public.fat_projeto_valido(new.projeto_omie) then
      insert into public.fat_contrato_projeto (contrato, projeto_omie) values (new.contrato, new.projeto_omie) on conflict (contrato) do nothing;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists trg_fat_itens_projeto_contrato on public.fat_itens;
create trigger trg_fat_itens_projeto_contrato before insert or update of contrato, projeto_omie on public.fat_itens for each row execute function public.fat_itens_projeto_contrato_trg();

-- troca o tipo do contrato e de todos os seus itens
create or replace function public.fat_contrato_projeto_definir(p_contrato text, p_projeto text) returns int
language plpgsql security definer set search_path = public as $$
declare v_n int := 0; r record;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para corrigir o cadastro do faturamento.' using errcode = '42501'; end if;
  p_contrato := nullif(trim(coalesce(p_contrato, '')), '');
  if p_contrato is null then raise exception 'Informe o contrato.'; end if;
  if not public.fat_projeto_valido(p_projeto) then raise exception 'Tipo inválido: use Constante, Variavel, Pre Nota, Validação ou Projeto 30-.'; end if;
  insert into public.fat_contrato_projeto (contrato, projeto_omie, atualizado_por) values (p_contrato, p_projeto, auth.uid())
  on conflict (contrato) do update set projeto_omie = excluded.projeto_omie, atualizado_em = now(), atualizado_por = excluded.atualizado_por;
  for r in select i.id from public.fat_itens i where i.contrato = p_contrato and i.projeto_omie is distinct from p_projeto order by i.id loop
    perform public.fat_atualizar_item(r.id, jsonb_build_object('projeto_omie', p_projeto));
    v_n := v_n + 1;
  end loop;
  return v_n;
end $$;

-- exclui itens (o serviço de um contrato, ou um item): arquiva e apaga; quem cobrou no mês anterior ao último ciclo vira INATIVO
create or replace function public.fat_itens_excluir(p_ids jsonb) returns jsonb
language plpgsql security definer set search_path = public as $$
declare v_ult date; v_exc int := 0; v_ina int := 0; r record;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para excluir itens do cadastro do faturamento.' using errcode = '42501'; end if;
  if p_ids is null or jsonb_typeof(p_ids) <> 'array' or jsonb_array_length(p_ids) = 0 then raise exception 'Escolha o que excluir.'; end if;
  select max(competencia) into v_ult from public.fat_linhas;
  for r in
    select i.id, i.status,
           (v_ult is not null and exists (select 1 from public.fat_linhas l where l.item_id = i.id and l.competencia = (v_ult - interval '1 month')::date and l.cobra and coalesce(l.valor_calc, 0) > 0)) as cobrou_antes
      from public.fat_itens i where i.id in (select (x.value)::bigint from jsonb_array_elements_text(p_ids) x(value)) order by i.id
  loop
    if r.cobrou_antes then
      if r.status is distinct from 'INATIVO' then perform public.fat_atualizar_item(r.id, jsonb_build_object('status', 'INATIVO')); end if;
      v_ina := v_ina + 1;
    else
      insert into public.fat_itens_removidos (id, removido_por, motivo, item)
      select i.id, auth.uid(), 'Excluído pelo usuário no cadastro', to_jsonb(i) from public.fat_itens i where i.id = r.id
      on conflict (id) do update set removido_em = now(), removido_por = excluded.removido_por, item = excluded.item;
      delete from public.fat_itens where id = r.id;
      v_exc := v_exc + 1;
    end if;
  end loop;
  return jsonb_build_object('excluidos', v_exc, 'inativados', v_ina);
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
revoke execute on function public.fat_itens_projeto_contrato_trg() from authenticated;
revoke execute on function public.casos_titulos_trg() from authenticated;

notify pgrst, 'reload schema';

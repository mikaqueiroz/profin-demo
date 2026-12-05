-- ProFin — atualização 0156 (Faturamento fechado não pode ser editado de novo no mês; novos motivos na Análise de faturamento). Pode ser rodado de novo sem erro.
-- Rode no SQL Editor, ANTES de publicar o site novo.

-- ProFin 0156 — Cálculo de faturamento fechado não pode ser editado de novo (no mês) + dois motivos novos na Análise de faturamento.
-- 1) “Fechado” = conferência do mês concluída (fat_conferencia.concluida_em). Depois disso nada que compõe o cálculo daquele mês pode mudar:
--    um gatilho recusa inclusão, alteração e exclusão nas tabelas do mês (linhas calculadas, ajustes manuais por item/contrato/serviço, validação, andamento/checklist, revisões,
--    vínculos revisados, consultas, uso e placas). Recalcular (fat_calcular) cai nessa trava, assim como importar o consolidado do mês.
--    • fat_conferencia_iniciar não reabre mais um mês concluído;
--    • fat_conferencia_reabrir passa a exigir ADMINISTRADOR e um motivo escrito (mín. 10 caracteres), que fica registrado na nota do mês e na auditoria.
--    O cadastro (contratos, serviços, preços) continua editável: vale para os meses ainda abertos.
-- 2) Análise de faturamento: motivos “Não faturado ainda, aguardando pré-nota” e “Não faturado ainda, aguardando CX”.
-- Pode ser rodado de novo sem erro.

-- 2) motivos novos
insert into public.analise_faturamento_motivos (motivo, descricao, ordem) values
  ('Não faturado ainda, aguardando pré-nota', 'O faturamento do cliente ainda não foi lançado porque a pré-nota está aguardando retorno do cliente.', 12),
  ('Não faturado ainda, aguardando CX', 'O faturamento do cliente ainda não foi lançado: aguardando posição do CX (cancelamento, ajuste de valor ou retorno do cliente).', 13)
on conflict (motivo) do nothing;

-- 1) a trava
create or replace function public.fat_competencia_fechada(p date) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.fat_conferencia c where c.competencia = date_trunc('month', p)::date and c.concluida_em is not null)
$$;

create or replace function public.fat_trava_competencia_trg() returns trigger
language plpgsql security definer set search_path = public as $$
declare v date;
begin
  if tg_op in ('UPDATE', 'DELETE') then
    v := old.competencia;
    if v is not null and public.fat_competencia_fechada(v) then raise exception 'O faturamento de % já foi fechado e não pode mais ser editado.', to_char(v, 'MM/YYYY'); end if;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    v := new.competencia;
    if v is not null and public.fat_competencia_fechada(v) then raise exception 'O faturamento de % já foi fechado e não pode mais ser editado.', to_char(v, 'MM/YYYY'); end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

do $$
declare t text;
begin
  foreach t in array array['fat_linhas', 'fat_ajustes', 'fat_ajuste_contrato', 'fat_ajuste_servico', 'fat_andamento', 'fat_validacao_contrato', 'fat_revisoes', 'fat_vinculo_revisoes', 'fat_contrato_consulta', 'fat_uso', 'fat_placas'] loop
    execute format('drop trigger if exists trg_trava_fechamento on public.%I', t);
    execute format('create trigger trg_trava_fechamento before insert or update or delete on public.%I for each row execute function public.fat_trava_competencia_trg()', t);
  end loop;
end $$;

-- iniciar não reabre o que já foi concluído
create or replace function public.fat_conferencia_iniciar(p_competencia date, p_nota text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_comp date := date_trunc('month', p_competencia)::date; v_nome text;
begin
  if not public.has_role('admin', 'analista') then raise exception 'Sem permissão para iniciar a conferência do faturamento.' using errcode = '42501'; end if;
  if public.fat_competencia_fechada(v_comp) then raise exception 'O faturamento de % já foi fechado e não pode mais ser editado.', to_char(v_comp, 'MM/YYYY'); end if;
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

-- reabrir: só administrador, com motivo escrito (fica na nota do mês e na auditoria)
drop function if exists public.fat_conferencia_reabrir(date);
create or replace function public.fat_conferencia_reabrir(p_competencia date, p_motivo text default null) returns void
language plpgsql security definer set search_path = public as $$
declare v_comp date := date_trunc('month', p_competencia)::date; v_nome text; v_motivo text := nullif(trim(coalesce(p_motivo, '')), '');
begin
  if not public.has_role('admin') then raise exception 'Só o administrador reabre um faturamento fechado.' using errcode = '42501'; end if;
  if v_motivo is null or length(v_motivo) < 10 then raise exception 'Escreva o motivo da reabertura (mín. 10 caracteres).'; end if;
  if not public.fat_competencia_fechada(v_comp) then raise exception 'O faturamento de % não está fechado.', to_char(v_comp, 'MM/YYYY'); end if;
  select coalesce(nome, email) into v_nome from public.profiles where id = auth.uid();
  update public.fat_conferencia set concluida_em = null, concluida_por_nome = null,
         nota = trim(both E'\n' from coalesce(nota, '') || E'\n' || 'Reaberta em ' || to_char(now(), 'DD/MM/YYYY') || ' por ' || coalesce(v_nome, '—') || ': ' || v_motivo)
   where competencia = v_comp;
end $$;

revoke execute on function public.fat_trava_competencia_trg() from public, authenticated;
grant execute on function public.fat_competencia_fechada(date), public.fat_conferencia_iniciar(date, text), public.fat_conferencia_reabrir(date, text) to authenticated;

notify pgrst, 'reload schema';
select public.registrar_versao(156, 'fechamento_do_faturamento_trava_o_mes');

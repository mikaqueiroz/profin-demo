-- ProFin 0008 — RLS e permissões do módulo de renovação de contratos.
--   admin / analista : tudo (perfis, índices, ciclos, etapas do Financeiro)
--   cx               : lê; registra as 3 verificações de comunicação (definir_cx_renovacao)
--   gestao           : somente leitura

do $$
declare t text;
begin
  foreach t in array array['indices_correcao', 'renovacao_regua', 'renovacao_perfil', 'renovacao_ciclos', 'renovacao_etapas_feitas']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select public.is_member()))', t || '_select', t);
  end loop;

  foreach t in array array['indices_correcao', 'renovacao_perfil', 'renovacao_ciclos']
  loop
    execute format('create policy %I on public.%I for insert to authenticated with check ((select public.has_role(''admin'', ''analista'')))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select public.has_role(''admin'', ''analista''))) with check ((select public.has_role(''admin'', ''analista'')))', t || '_update', t);
  end loop;
end $$;

create policy indices_delete on public.indices_correcao for delete to authenticated using ((select public.has_role('admin', 'analista')));
create policy ciclos_delete  on public.renovacao_ciclos for delete to authenticated using ((select public.has_role('admin', 'analista')));
-- etapas: a carga inicial da planilha insere direto; o dia a dia usa as funções (que registram quem concluiu)
create policy etapas_insert  on public.renovacao_etapas_feitas for insert to authenticated
  with check ((select public.has_role('admin', 'analista')) and feita_por = (select auth.uid()));
create policy regua_renovacao_update on public.renovacao_regua for update to authenticated
  using ((select public.has_role('admin'))) with check ((select public.has_role('admin')));

-- ── Privilégios ─────────────────────────────────────────────────────────────
revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
-- Função interna: só as funções públicas (SECURITY DEFINER, com checagem de papel) podem chamá-la.
revoke execute on function public._renovacao_set_etapa(text, date, text, boolean, text) from authenticated;

-- ProFin 0006 — RLS e permissões por perfil (documentação, seção 3).
--
--   admin    : tudo, inclusive parâmetros, régua e usuários
--   analista : lê tudo; importa, registra contatos, exceções, cartório e fecha o mês
--   cx       : lê tudo; registra contatos e observações (via registrar_contato / atualizar_caso)
--   gestao   : somente leitura
--
-- Leitura: qualquer membro (perfil ativo e e-mail do domínio). Quem não é membro não lê nada.
-- IMPORTANTE (desempenho): as funções entram como `(select ...)` para o Postgres avaliá-las UMA vez
-- por consulta (InitPlan) e não uma vez por linha — com 30 mil títulos a diferença é de segundos.

do $$
declare t text;
begin
  foreach t in array array[
    'config_acesso', 'admins_iniciais', 'profiles', 'clientes', 'contratos', 'titulos', 'parametros',
    'regua_etapas', 'regua_marcos', 'cartorio', 'cobranca_casos', 'interacoes_cobranca', 'negociacoes',
    'excecoes_faturamento', 'score_atual', 'snapshot_score', 'snapshot_indicadores', 'importacoes_log', 'audit_log',
    'assiduidade_validacoes', 'assiduidade_ciente']
  loop
    -- sem FORCE: funções SECURITY DEFINER (donas das tabelas) precisam escrever em snapshots/casos/auditoria
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- Leitura para membros (exceto tabelas administrativas, tratadas abaixo)
do $$
declare t text;
begin
  foreach t in array array[
    'clientes', 'contratos', 'titulos', 'parametros', 'regua_etapas', 'regua_marcos', 'cartorio', 'cobranca_casos',
    'interacoes_cobranca', 'negociacoes', 'excecoes_faturamento', 'score_atual', 'snapshot_score',
    'snapshot_indicadores', 'importacoes_log', 'assiduidade_validacoes', 'assiduidade_ciente']
  loop
    execute format('create policy %I on public.%I for select to authenticated using ((select public.is_member()))', t || '_select', t);
  end loop;
end $$;

-- Escrita: admin + analista (dados Omie, cartório, exceções, negociações)
do $$
declare t text;
begin
  foreach t in array array['clientes', 'contratos', 'titulos', 'cartorio', 'negociacoes', 'excecoes_faturamento']
  loop
    execute format('create policy %I on public.%I for insert to authenticated with check ((select public.has_role(''admin'', ''analista'')))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select public.has_role(''admin'', ''analista''))) with check ((select public.has_role(''admin'', ''analista'')))', t || '_update', t);
  end loop;
end $$;
create policy cartorio_delete  on public.cartorio  for delete to authenticated using ((select public.has_role('admin', 'analista')));
create policy excecoes_delete  on public.excecoes_faturamento for delete to authenticated using ((select public.has_role('admin', 'analista')));

-- Log de importações: admin + analista inserem
create policy importacoes_insert on public.importacoes_log for insert to authenticated
  with check ((select public.has_role('admin', 'analista')) and usuario = (select auth.uid()));

-- Parâmetros e régua: somente admin (nova versão = novo insert; toda mudança vai para a auditoria; sem delete)
create policy parametros_insert on public.parametros for insert to authenticated with check ((select public.has_role('admin')));
create policy parametros_update on public.parametros for update to authenticated
  using ((select public.has_role('admin'))) with check ((select public.has_role('admin')));   -- correção no mesmo dia; auditada
create policy regua_update      on public.regua_etapas for update to authenticated
  using ((select public.has_role('admin'))) with check ((select public.has_role('admin')));

-- Interações: append-only. Insert direto só para quem pode cobrar; o caminho normal é registrar_contato().
create policy interacoes_insert on public.interacoes_cobranca for insert to authenticated
  with check ((select public.has_role('admin', 'analista', 'cx')) and responsavel = (select auth.uid()));

-- cobranca_casos e snapshots: escritos apenas pelas funções SECURITY DEFINER (sem política de escrita).

-- Perfis: todo membro vê a lista (para atribuir responsável); só admin altera.
create policy profiles_select_self  on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select public.is_member()));
create policy profiles_update_admin on public.profiles for update to authenticated
  using ((select public.has_role('admin'))) with check ((select public.has_role('admin')));

-- Domínio, admins iniciais e auditoria: somente admin lê; ninguém escreve pela API.
create policy config_acesso_select   on public.config_acesso   for select to authenticated using ((select public.has_role('admin')));
create policy admins_iniciais_select on public.admins_iniciais for select to authenticated using ((select public.has_role('admin')));
create policy audit_select           on public.audit_log       for select to authenticated using ((select public.has_role('admin')));

-- ── Privilégios de objeto ───────────────────────────────────────────────────
revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon;
revoke all on all functions in schema public from public;

grant usage on schema public to authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant usage, select on all sequences in schema public to authenticated;
grant execute on all functions in schema public to authenticated;
-- Funções "de gatilho" e auxiliares internas não precisam ser chamáveis pela API, mas é inofensivo:
-- toda chamada passa pelas checagens de papel acima.

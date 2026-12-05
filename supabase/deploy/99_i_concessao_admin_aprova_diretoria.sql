-- ProFin — atualização 0107 (concessões: o administrador também aprova na etapa da Diretoria). Para bancos que JÁ rodaram 0106. Pode ser rodado de novo sem erro.
-- Rode no SQL Editor.

-- ProFin 0107 — Concessões: o administrador também pode aprovar na etapa da Diretoria.
-- Antes o administrador só decidia como Financeiro e a etapa da Diretoria exigia um login com o nível Diretoria. Agora o administrador decide as DUAS etapas (Financeiro e Diretoria);
-- quem tem o nível Diretoria ou Financeiro vinculado em Configurações → Usuários continua decidindo como antes. Quem aprova fica registrado na própria concessão (financeiro_por / diretoria_por).
-- Pode ser rodado de novo sem erro.

create or replace function public.has_aprovador(p_nivel text) returns boolean
language sql stable security definer set search_path = public as $$
  select (p_nivel in ('financeiro', 'diretoria') and public.has_role('admin'))
      or exists (select 1 from public.concessao_aprovadores a where a.user_id = auth.uid() and a.nivel = p_nivel)
$$;

notify pgrst, 'reload schema';

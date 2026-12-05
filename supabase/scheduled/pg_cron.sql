-- ProFin — rotinas agendadas (aplicar à mão no SQL Editor do Supabase, depois das migrations).
-- Requer a extensão pg_cron (Database > Extensions). Horários em UTC: Brasília = UTC-3.

create extension if not exists pg_cron;

-- 06:10 (BRT) — recalcula o score de todos os clientes, depois da carga diária do Omie (06:00).
-- Hoje a carga é manual (Importações); quando a sincronização por API entrar, ela roda antes desta rotina.
select cron.schedule('profin-recalcular-score', '10 9 * * *', $$ select public.recalcular_score() $$);

-- Para remover: select cron.unschedule('profin-recalcular-score');

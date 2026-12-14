-- Human takeover per conversation: while ai_paused_until is in the future the
-- assistant stays quiet in that conversation. Set by the "Pausar IA" button
-- and automatically when someone replies by hand from the panel. Idempotent.
alter table public.conversations
  add column if not exists ai_paused_until timestamptz;

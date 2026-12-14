-- Moment of the last webhook Meta actually delivered for this company.
-- "Webhooks: assinado" only says the subscription call succeeded; this column
-- proves events are arriving.
alter table public.connections
  add column if not exists last_webhook_at timestamptz;

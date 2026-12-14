-- Every POST Meta sends to instagram-webhook, kept for diagnosis: did Meta
-- call us at all, was the signature valid, which account and fields came in.
-- No message text is stored here. Idempotent.
create table if not exists public.webhook_deliveries (
  id bigserial primary key,
  received_at timestamptz not null default now(),
  signature_ok boolean not null,
  object text not null default '',
  entry_ids text[] not null default '{}',
  fields text[] not null default '{}',
  company_id uuid references public.companies(id) on delete cascade
);
create index if not exists webhook_deliveries_received_idx on public.webhook_deliveries(received_at desc);
alter table public.webhook_deliveries enable row level security;
revoke all on public.webhook_deliveries from anon, authenticated;
grant all on public.webhook_deliveries to service_role;
grant usage, select on sequence public.webhook_deliveries_id_seq to service_role;

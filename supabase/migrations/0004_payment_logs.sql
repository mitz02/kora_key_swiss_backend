-- Webhook event log: every Squad webhook received, with its outcome.
-- Used by the admin dashboard to monitor payments in real time.
-- Read-only for clients (no RLS policies); written by the service role only.

create table if not exists public.webhook_events (
  id                      uuid primary key default gen_random_uuid(),
  event                   text not null default 'unknown',
  signature_valid         boolean not null default false,
  outcome                 text not null check (outcome in (
                            'credited',
                            'already_processed',
                            'unmatched',
                            'invalid_signature',
                            'missing_reference',
                            'ignored_non_credit',
                            'invalid_amount',
                            'error'
                          )),
  transaction_reference   text,
  payload                 jsonb not null default '{}'::jsonb,
  error_message           text,
  created_at              timestamptz not null default now()
);

create index if not exists idx_webhook_events_created on public.webhook_events (created_at desc);
create index if not exists idx_webhook_events_outcome on public.webhook_events (outcome);

alter table public.webhook_events enable row level security;

-- No client policies on purpose: the dashboard reads these through the
-- service-role client via /api/admin/payments/webhook-events.

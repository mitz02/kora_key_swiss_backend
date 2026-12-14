-- Expo push tokens for payment alerts (one row per vendor + device).

create table if not exists public.push_tokens (
  id                uuid primary key default gen_random_uuid(),
  vendor_id         uuid not null references public.vendors (id) on delete cascade,
  expo_push_token   text not null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (vendor_id, expo_push_token)
);

create index if not exists idx_push_tokens_vendor on public.push_tokens (vendor_id);

-- ---------------------------------------------------------------------------
-- updated_at trigger
-- ---------------------------------------------------------------------------
drop trigger if exists trg_push_tokens_updated_at on public.push_tokens;
create trigger trg_push_tokens_updated_at before update on public.push_tokens
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- RLS: vendors read their own tokens; only the service role (webhook +
-- register endpoint) writes, so there is no client insert policy.
-- ---------------------------------------------------------------------------
alter table public.push_tokens enable row level security;

drop policy if exists "push_tokens_select_self" on public.push_tokens;
create policy "push_tokens_select_self" on public.push_tokens
  for select using (vendor_id = auth.uid());

-- Admin layer: platform operators, audit trail, and app-wide config.
-- Writes to these tables happen only through the service-role client in the
-- API; clients get read access gated by is_admin().

-- ---------------------------------------------------------------------------
-- Admins (platform operators, keyed to Supabase Auth users)
-- Created before is_admin() — SQL functions validate relations at create.
-- ---------------------------------------------------------------------------
create table if not exists public.admins (
  id         uuid primary key references auth.users (id) on delete cascade,
  email      text not null unique,
  role       text not null default 'admin' check (role in ('owner', 'admin', 'viewer')),
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- is_admin(): security definer so policies can check the admins table without
-- recursing into its own RLS.
-- ---------------------------------------------------------------------------
create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.admins where id = auth.uid())
$$;

-- ---------------------------------------------------------------------------
-- Audit log (append-only): every admin mutation records who/what/when.
-- admin_id is intentionally not a foreign key so history survives roster edits.
-- ---------------------------------------------------------------------------
create table if not exists public.admin_audit_log (
  id          uuid primary key default gen_random_uuid(),
  admin_id    uuid,
  admin_email text,
  action      text not null,
  entity      text not null,
  entity_id   text,
  detail      jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);

create index if not exists idx_admin_audit_created on public.admin_audit_log (created_at desc);

-- ---------------------------------------------------------------------------
-- App config: feature flags, announcements, AI defaults — one store the
-- admin dashboard controls. Key/value so new settings need no migration.
-- ---------------------------------------------------------------------------
create table if not exists public.app_config (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now()
);

drop trigger if exists trg_app_config_updated_at on public.app_config;
create trigger trg_app_config_updated_at before update on public.app_config
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Vendor suspension (admin control over accounts)
-- ---------------------------------------------------------------------------
alter table public.vendors add column if not exists disabled boolean not null default false;
alter table public.vendors add column if not exists disabled_reason text;

-- ---------------------------------------------------------------------------
-- RLS: admins read; all writes go through the service role (no client write
-- policies on purpose).
-- ---------------------------------------------------------------------------
alter table public.admins enable row level security;
alter table public.admin_audit_log enable row level security;
alter table public.app_config enable row level security;

drop policy if exists "admins_roster" on public.admins;
create policy "admins_roster" on public.admins
  for select using (public.is_admin());

drop policy if exists "admins_audit_read" on public.admin_audit_log;
create policy "admins_audit_read" on public.admin_audit_log
  for select using (public.is_admin());

drop policy if exists "admins_config_read" on public.app_config;
create policy "admins_config_read" on public.app_config
  for select using (public.is_admin());

-- ---------------------------------------------------------------------------
-- Seed defaults (idempotent)
-- ---------------------------------------------------------------------------
insert into public.app_config (key, value) values
  ('announcement', 'null'::jsonb),
  ('feature_flags', '{"ai": true, "payments": true, "receipts": true}'::jsonb),
  ('ai', '{"model": "gpt-4o-mini", "max_tokens": 512}'::jsonb)
on conflict (key) do nothing;

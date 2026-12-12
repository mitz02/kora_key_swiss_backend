-- KoraKey / KeySwis backend schema
-- Identity model: vendors.id == auth.users.id (Supabase Auth).
-- Money is integer Naira (matches priceNaira / totalNaira / paidNaira in the app).

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------------
-- Vendors (a vendor account, keyed by Supabase Auth user)
-- ---------------------------------------------------------------------------
create table if not exists public.vendors (
  id            uuid primary key references auth.users (id) on delete cascade,
  kora_id       text unique not null check (kora_id ~ '^[A-Z0-9]{4}$'),
  full_name     text not null,
  business_name text,
  phone         text,
  verified      boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Product catalogue (mirrors src/types/product.ts Product)
-- ---------------------------------------------------------------------------
create type public.product_category as enum ('Bags', 'Accessories', 'Footwear', 'Electronics', 'Fabrics');
create type public.product_availability as enum ('In Stock', 'Low Stock', 'Out of Stock');

create table if not exists public.products (
  id            uuid primary key default gen_random_uuid(),
  vendor_id     uuid not null references public.vendors (id) on delete cascade,
  name          text not null,
  price_naira   integer not null check (price_naira >= 0),
  category      public.product_category not null,
  availability  public.product_availability not null default 'In Stock',
  stock_count   integer not null default 0 check (stock_count >= 0),
  description   text not null default '',
  sku           text not null default '',
  image_uri     text,
  variants      jsonb not null default '[]'::jsonb,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists idx_products_vendor on public.products (vendor_id);

-- ---------------------------------------------------------------------------
-- Customer debts / credit (mirrors src/types/keyboard.ts CustomerDebt)
-- Payments are append-only so history is auditable.
-- ---------------------------------------------------------------------------
create table if not exists public.customer_debts (
  id            uuid primary key default gen_random_uuid(),
  vendor_id     uuid not null references public.vendors (id) on delete cascade,
  customer_name text not null,
  phone         text,
  item_note     text not null default '',
  total_naira   integer not null check (total_naira >= 0),
  paid_naira    integer not null default 0 check (paid_naira >= 0),
  due_date      date,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint paid_le_total check (paid_naira <= total_naira)
);

create index if not exists idx_customer_debts_vendor on public.customer_debts (vendor_id);

create table if not exists public.debt_payments (
  id           uuid primary key default gen_random_uuid(),
  debt_id      uuid not null references public.customer_debts (id) on delete cascade,
  amount_naira integer not null check (amount_naira > 0),
  note         text,
  paid_at      timestamptz not null default now()
);

create index if not exists idx_debt_payments_debt on public.debt_payments (debt_id);

-- ---------------------------------------------------------------------------
-- Receipts (brand profile + line items; mirrors ReceiptBrandProfile/ReceiptLineItem)
-- ---------------------------------------------------------------------------
create table if not exists public.receipt_brands (
  vendor_id     uuid primary key references public.vendors (id) on delete cascade,
  business_name text not null default '',
  tagline       text not null default '',
  phone         text not null default '',
  logo_uri      text,
  accent_color  text not null default '#10b981',
  updated_at    timestamptz not null default now()
);

create table if not exists public.receipts (
  id           uuid primary key default gen_random_uuid(),
  vendor_id    uuid not null references public.vendors (id) on delete cascade,
  receipt_no   text not null,
  customer     text not null default '',
  items        jsonb not null default '[]'::jsonb,
  total_naira  integer not null default 0 check (total_naira >= 0),
  footer_note  text,
  created_at   timestamptz not null default now(),
  unique (vendor_id, receipt_no)
);

create index if not exists idx_receipts_vendor on public.receipts (vendor_id);

-- ---------------------------------------------------------------------------
-- Quick replies (mirrors QuickReply)
-- ---------------------------------------------------------------------------
create type public.quick_reply_category as enum ('Sales', 'Payments', 'Delivery', 'Customer Support');

create table if not exists public.quick_replies (
  id          uuid primary key default gen_random_uuid(),
  vendor_id   uuid not null references public.vendors (id) on delete cascade,
  title       text not null,
  message     text not null,
  category    public.quick_reply_category not null default 'Sales',
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

create index if not exists idx_quick_replies_vendor on public.quick_replies (vendor_id);

-- ---------------------------------------------------------------------------
-- Keyboard settings mirror (vendor_keyboard_settings_v1) — optional account restore
-- ---------------------------------------------------------------------------
create table if not exists public.keyboard_settings (
  vendor_id  uuid primary key references public.vendors (id) on delete cascade,
  settings   jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- updated_at trigger
-- ---------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists trg_products_updated_at on public.products;
create trigger trg_products_updated_at before update on public.products
  for each row execute function public.set_updated_at();

drop trigger if exists trg_customer_debts_updated_at on public.customer_debts;
create trigger trg_customer_debts_updated_at before update on public.customer_debts
  for each row execute function public.set_updated_at();

drop trigger if exists trg_quick_replies_updated_at on public.quick_replies;
create trigger trg_quick_replies_updated_at before update on public.quick_replies
  for each row execute function public.set_updated_at();

drop trigger if exists trg_vendors_updated_at on public.vendors;
create trigger trg_vendors_updated_at before update on public.vendors
  for each row execute function public.set_updated_at();

drop trigger if exists trg_receipt_brands_updated_at on public.receipt_brands;
create trigger trg_receipt_brands_updated_at before update on public.receipt_brands
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Row Level Security: every vendor sees only their own rows.
-- ---------------------------------------------------------------------------
alter table public.vendors enable row level security;
alter table public.products enable row level security;
alter table public.customer_debts enable row level security;
alter table public.debt_payments enable row level security;
alter table public.receipt_brands enable row level security;
alter table public.receipts enable row level security;
alter table public.quick_replies enable row level security;
alter table public.keyboard_settings enable row level security;

drop policy if exists "vendors_self" on public.vendors;
create policy "vendors_self" on public.vendors
  for select using (id = auth.uid());

drop policy if exists "vendors_insert_self" on public.vendors;
create policy "vendors_insert_self" on public.vendors
  for insert with check (id = auth.uid());

drop policy if exists "vendors_update_self" on public.vendors;
create policy "vendors_update_self" on public.vendors
  for update using (id = auth.uid());

drop policy if exists "products_self" on public.products;
create policy "products_self" on public.products
  for all using (vendor_id = auth.uid()) with check (vendor_id = auth.uid());

drop policy if exists "customer_debts_self" on public.customer_debts;
create policy "customer_debts_self" on public.customer_debts
  for all using (vendor_id = auth.uid()) with check (vendor_id = auth.uid());

-- debt_payments: reachable only through the parent debt
drop policy if exists "debt_payments_self" on public.debt_payments;
create policy "debt_payments_self" on public.debt_payments
  for all using (
    exists (
      select 1 from public.customer_debts d
      where d.id = debt_id and d.vendor_id = auth.uid()
    )
  )
  with check (
    exists (
      select 1 from public.customer_debts d
      where d.id = debt_id and d.vendor_id = auth.uid()
    )
  );

drop policy if exists "receipt_brands_self" on public.receipt_brands;
create policy "receipt_brands_self" on public.receipt_brands
  for all using (vendor_id = auth.uid()) with check (vendor_id = auth.uid());

drop policy if exists "receipts_self" on public.receipts;
create policy "receipts_self" on public.receipts
  for all using (vendor_id = auth.uid()) with check (vendor_id = auth.uid());

drop policy if exists "quick_replies_self" on public.quick_replies;
create policy "quick_replies_self" on public.quick_replies
  for all using (vendor_id = auth.uid()) with check (vendor_id = auth.uid());

drop policy if exists "keyboard_settings_self" on public.keyboard_settings;
create policy "keyboard_settings_self" on public.keyboard_settings
  for all using (vendor_id = auth.uid()) with check (vendor_id = auth.uid());

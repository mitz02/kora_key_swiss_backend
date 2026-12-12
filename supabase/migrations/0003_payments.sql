-- Squad payments: virtual accounts, wallet, and transaction ledger.
-- Money is stored in integer Kobo (1 NGN = 100 kobo) for Squad precision;
-- API responses convert to Naira where needed.

-- ---------------------------------------------------------------------------
-- Virtual accounts (one per vendor for receiving)
-- ---------------------------------------------------------------------------
create table if not exists public.virtual_accounts (
  id                      uuid primary key default gen_random_uuid(),
  vendor_id               uuid not null unique references public.vendors (id) on delete cascade,
  customer_identifier     text not null unique,
  virtual_account_number  text not null unique,
  bank_code               text not null default '058',
  beneficiary_account     text,
  first_name              text not null,
  last_name               text not null,
  middle_name             text not null default '',
  email                   text not null,
  phone                   text not null,
  address                 text not null default '',
  dob                     text,
  gender                  text check (gender in ('1', '2')),
  bvn                     text,
  status                  text not null default 'active' check (status in ('active', 'disabled')),
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now()
);

create index if not exists idx_virtual_accounts_vendor on public.virtual_accounts (vendor_id);

-- ---------------------------------------------------------------------------
-- Wallet balance (kobo). Debits never let balance go negative.
-- ---------------------------------------------------------------------------
create table if not exists public.wallets (
  vendor_id     uuid primary key references public.vendors (id) on delete cascade,
  balance_kobo  bigint not null default 0 check (balance_kobo >= 0),
  currency      text not null default 'NGN',
  updated_at    timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Transaction ledger (credits + debits). transaction_reference is unique so
-- Squad webhook retries / re-queries cannot double-credit.
-- ---------------------------------------------------------------------------
create type public.payment_txn_type as enum ('credit', 'debit');
create type public.payment_txn_status as enum ('pending', 'success', 'failed', 'reversed');

create table if not exists public.payment_transactions (
  id                      uuid primary key default gen_random_uuid(),
  vendor_id               uuid not null references public.vendors (id) on delete cascade,
  type                    public.payment_txn_type not null,
  status                  public.payment_txn_status not null default 'pending',
  transaction_reference   text not null unique,
  amount_kobo             bigint not null check (amount_kobo > 0),
  settled_kobo            bigint,
  fee_kobo                bigint not null default 0 check (fee_kobo >= 0),
  currency                text not null default 'NGN',
  channel                 text not null default 'virtual-account',
  direction               text not null default 'inbound' check (direction in ('inbound', 'outbound')),
  virtual_account_number  text,
  counterparty_name       text,
  counterparty_account    text,
  counterparty_bank_code  text,
  remark                  text,
  nip_transaction_ref     text,
  raw_payload             jsonb not null default '{}'::jsonb,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now()
);

create index if not exists idx_payment_txn_vendor on public.payment_transactions (vendor_id, created_at desc);
create index if not exists idx_payment_txn_status on public.payment_transactions (status);
create index if not exists idx_payment_txn_va on public.payment_transactions (virtual_account_number);

-- ---------------------------------------------------------------------------
-- updated_at triggers
-- ---------------------------------------------------------------------------
drop trigger if exists trg_virtual_accounts_updated_at on public.virtual_accounts;
create trigger trg_virtual_accounts_updated_at before update on public.virtual_accounts
  for each row execute function public.set_updated_at();

drop trigger if exists trg_wallets_updated_at on public.wallets;
create trigger trg_wallets_updated_at before update on public.wallets
  for each row execute function public.set_updated_at();

drop trigger if exists trg_payment_transactions_updated_at on public.payment_transactions;
create trigger trg_payment_transactions_updated_at before update on public.payment_transactions
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- RLS: vendor-owned rows only. Webhooks / transfers use the service role.
-- ---------------------------------------------------------------------------
alter table public.virtual_accounts enable row level security;
alter table public.wallets enable row level security;
alter table public.payment_transactions enable row level security;

drop policy if exists "virtual_accounts_self" on public.virtual_accounts;
create policy "virtual_accounts_self" on public.virtual_accounts
  for all using (vendor_id = auth.uid()) with check (vendor_id = auth.uid());

drop policy if exists "wallets_self" on public.wallets;
create policy "wallets_self" on public.wallets
  for select using (vendor_id = auth.uid());

drop policy if exists "payment_transactions_self" on public.payment_transactions;
create policy "payment_transactions_self" on public.payment_transactions
  for select using (vendor_id = auth.uid());

-- ---------------------------------------------------------------------------
-- Atomic credit: insert ledger row + bump wallet, or no-op if ref exists.
-- Used by the Squad webhook (service role only).
-- ---------------------------------------------------------------------------
create or replace function public.apply_inbound_payment(
  p_vendor_id uuid,
  p_reference text,
  p_amount_kobo bigint,
  p_settled_kobo bigint,
  p_fee_kobo bigint,
  p_payload jsonb default '{}'::jsonb
)
returns table (already_processed boolean, wallet_balance_kobo bigint)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_balance bigint;
begin
  if exists (
    select 1 from public.payment_transactions
    where transaction_reference = p_reference
  ) then
    select balance_kobo into v_balance
    from public.wallets where vendor_id = p_vendor_id;

    return query select true, coalesce(v_balance, 0);
    return;
  end if;

  insert into public.payment_transactions (
    vendor_id, type, status, transaction_reference,
    amount_kobo, settled_kobo, fee_kobo, currency, channel, direction,
    virtual_account_number, counterparty_name, remark, raw_payload
  ) values (
    p_vendor_id, 'credit', 'success', p_reference,
    p_amount_kobo, p_settled_kobo, p_fee_kobo,
    coalesce(p_payload->>'currency', 'NGN'),
    coalesce(p_payload->>'channel', 'virtual-account'),
    'inbound',
    p_payload->>'virtual_account_number',
    p_payload->>'sender_name',
    p_payload->>'remarks',
    p_payload
  );

  insert into public.wallets (vendor_id, balance_kobo)
  values (p_vendor_id, coalesce(p_settled_kobo, p_amount_kobo))
  on conflict (vendor_id) do update
    set balance_kobo = wallets.balance_kobo + excluded.balance_kobo,
        updated_at = now();

  select balance_kobo into v_balance
  from public.wallets where vendor_id = p_vendor_id;

  return query select false, coalesce(v_balance, 0);
end;
$$;

-- Revoke from authenticated clients; webhook uses service role.
revoke execute on function public.apply_inbound_payment(uuid, text, bigint, bigint, bigint, jsonb)
  from public, anon, authenticated;

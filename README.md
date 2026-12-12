# KoraKey Backend

Node.js + Supabase backend for the **KeySwis / KoraKey** vendor keyboard (`../vendor-assistant`).

## Stack

- **Node.js 20+ / TypeScript / Express** — REST API
- **Supabase** — Postgres, Auth (vendor accounts), Row Level Security
- **Zod** — request validation

## What it covers

| Route | Maps to (app) |
|---|---|
| `POST /api/ai/action` | `src/services/aiService.ts` — LLM proxy (key stays server-side) |
| `GET/POST/PUT/DELETE /api/products` | `catalogueService.ts` / `Product` |
| `GET/POST/PUT/DELETE /api/debts`, `POST /api/debts/:id/payments` | `debtService.ts` / `CustomerDebt` |
| `GET/POST/PUT/DELETE /api/quick-replies` | `quickRepliesService.ts` / `QuickReply` |
| `GET/PUT /api/receipts/brand`, `GET/POST /api/receipts` | `receiptService.ts` |
| `/api/payments/*` | Squad virtual accounts, wallet, transfers (see Payments) |
| `/api/admin/*` | admin dashboard API (see below) |
| `GET /health` | health check |

Keyboard settings, prediction learning data, and clipboard stay on-device (privacy / latency) — see the app's AsyncStorage keys.

## Setup

```bash
cd backend
npm install
cp .env.example .env   # fill in Supabase URL + keys
```

### Database

Using the Supabase CLI:

```bash
npx supabase init        # if supabase/ already exists, skip
npx supabase link --project-ref <your-ref>
npx supabase db push     # applies supabase/migrations/0001_init.sql
```

Or paste `supabase/migrations/0001_init.sql` into the Supabase SQL editor.

### Run

```bash
npm run dev       # http://localhost:3000
npm run typecheck
```

## Auth

All `/api/*` routes except `/health` require `Authorization: Bearer <supabase access token>`.

The server creates a Supabase client **per request with the caller's JWT**, so Postgres RLS
(`vendor_id = auth.uid()`) scopes every query to that vendor. The service-role key is only
used server-side — never expose it to the app; the client only needs `EXPO_PUBLIC_API_URL`.

## Admin dashboard

A web admin SPA lives in `dashboard/` (Vite + React + TS). It signs in with
Supabase Auth (email + password) and calls the `/api/admin/*` API with that JWT;
the server verifies membership in the `admins` table via the service-role client.

### Routes

| Route | What it does |
|---|---|
| `GET /api/admin/stats` | Platform counters (vendors, products, debts, outstanding Naira, …) |
| `GET /api/admin/vendors` | All vendor accounts |
| `PATCH /api/admin/vendors/:id` | Verify / suspend / edit a vendor |
| `DELETE /api/admin/vendors/:id` | Delete auth user (cascades all their data) |
| `GET /api/admin/products`, `PUT/DELETE /api/admin/products/:id` | Cross-vendor product moderation |
| `GET /api/admin/debts`, `DELETE /api/admin/debts/:id` | Cross-vendor debt records |
| `GET /api/admin/quick-replies`, `PUT/DELETE /api/admin/quick-replies/:id` | Canned responses |
| `GET /api/admin/config`, `PUT /api/admin/config/:key` | App config (feature flags, announcements) |
| `GET /api/admin/admins`, `POST/DELETE /api/admin/admins` | Admin roster (last owner is protected) |
| `GET /api/admin/audit-log` | Every admin mutation |
| `GET /api/admin/payments/stats` | Money at a glance: 30d volume, wallet total, success rate |
| `GET /api/admin/payments/transactions` | All vendors' transactions (`?status=&type=&limit=`) |
| `GET /api/admin/payments/wallets` | Every wallet with vendor identity |
| `GET /api/admin/payments/virtual-accounts` | Every virtual account with vendor identity |
| `GET /api/admin/payments/webhook-events` | Webhook monitor feed (`?outcome=&limit=`) |

Every mutation is written to `admin_audit_log` (best-effort). Suspended vendors
(`vendors.disabled`) get **403 Account suspended by admin** on all vendor routes.

### Setup

```bash
cd dashboard
npm install
cp .env.example .env   # VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY (same project as backend)
npm run dev            # http://localhost:5173 — proxies /api to :3000
```

Production: `npm run build` writes `dashboard/dist`, which Express serves
(statically + SPA fallback) when the backend runs — so `http://localhost:3000/`
is the dashboard.

### Bootstrap the first admin

The roster gates dashboard access, so the first account is created by SQL
(Supabase SQL editor) — sign up the user first (Supabase Dashboard →
Authentication → Users → Add user), then:

```sql
insert into public.admins (id, email, role)
select id, email, 'owner' from auth.users
where email = 'you@example.com'
on conflict (id) do update set role = 'owner';
```

After that, use the dashboard's **Admins** page (email + optional password) to
add more — it creates the auth user when a password is given.

### Roles

- `owner` — full access (at least one owner always required; cannot remove the last one)
- `admin` — full access
- `viewer` — same API for now; reserved for read-only enforcement

### Database

`supabase/migrations/0002_admin.sql` adds: `admins`, `admin_audit_log`,
`app_config`, `vendors.disabled`, `is_admin()` and read-only RLS policies for
admin queries. Admin writes go through the service-role client only.

## Payments (Squad)

Virtual accounts (receive), wallet balance, and bank transfers (send) via
[Squad](https://docs.squadco.com). Requires `SQUAD_*` env vars (sandbox keys
from [sandbox.squadco.com](https://sandbox.squadco.com)).

### Setup

1. Create a Squad sandbox account and copy **Secret Key**, **Public Key**, **Merchant ID** into `.env`.
2. Set `SQUAD_BENEFICIARY_ACCOUNT` to your GTBank settlement account (required for virtual accounts).
3. Apply `supabase/migrations/0003_payments.sql`.
4. In Squad Dashboard → Profile → API & Webhook, set **Webhook URL** to:
   `https://<your-host>/api/payments/webhooks/squad`

### Endpoints (all except webhook need `Authorization: Bearer <supabase token>`)

| Method | Route | What it does |
|---|---|---|
| `GET` | `/api/payments/virtual-accounts` | List the vendor's virtual account(s) |
| `POST` | `/api/payments/virtual-accounts` | Create a Squad virtual account (BVN, DOB, phone, address, gender required by Squad) |
| `GET` | `/api/payments/balance` | Wallet balance (Naira + kobo) |
| `POST` | `/api/payments/lookup` | Resolve recipient bank account name before sending |
| `POST` | `/api/payments/transfers` | Send money to a Nigerian bank account (debits wallet) |
| `GET` | `/api/payments/transfers` | Outbound transfer history |
| `POST` | `/api/payments/transfers/:ref/requery` | Re-query Squad transfer status |
| `GET` | `/api/payments/transactions` | Inbound + outbound ledger (`?type=credit\|debit`) |
| `POST` | `/api/payments/webhooks/squad` | Squad credit notifications (HMAC `x-squad-signature`, idempotent) |

**Money model:** incoming virtual-account credits settle the wallet (after fees);
outgoing transfers require wallet balance ≥ amount and call Squad `/payout/transfer`.
Amounts are integer Naira in the app; the DB stores kobo.

**Duplicate safety:** `payment_transactions.transaction_reference` is unique —
webhook retries and re-queries cannot double-credit (`apply_inbound_payment` RPC).

## Deploy (Vercel)

The Express API and the admin dashboard ship as **one** Vercel project
(`vercel.json` at the repo root): the dashboard build is served as static files
from the CDN, `/api/*` and `/health` route to the Express function. Supabase
keeps hosting the database and auth.

1. **Push the repo to GitHub** (Vercel deploys from git):
   ```bash
   cd backend
   git init && git add -A && git commit -m "backend + admin dashboard"
   gh repo create korakey-backend --private --source . --push
   ```
2. **Import at [vercel.com/new](https://vercel.com/new)** → pick the repo.
   `vercel.json` supplies build command, output directory, and routing.
3. **Set env vars** (Vercel → Project → Settings → Environment Variables),
   scoped to Production + Preview:
   | Var | Value |
   |---|---|
   | `VITE_SUPABASE_URL` | `https://<ref>.supabase.co` (build-time) |
   | `VITE_SUPABASE_ANON_KEY` | Supabase anon key (build-time) |
   | `SUPABASE_URL` | same URL |
   | `SUPABASE_ANON_KEY` | same anon key |
   | `SUPABASE_SERVICE_ROLE_KEY` | service-role key |
   | `SQUAD_*` | from Squad sandbox dashboard |
   | `CORS_ORIGIN` | `*` or your Vercel URL |

   `VITE_*` are inlined when Vite builds the dashboard — changing them requires
   a redeploy (Vercel → Deployments → Redeploy → *Clear cache & redeploy*).
   The API fails fast (`config.ts` throws) until `SUPABASE_*` are set.
4. **After the first deploy**, point Squad at the webhook:
   `https://<project>.vercel.app/api/payments/webhooks/squad`
5. Open `https://<project>.vercel.app/` → the admin dashboard (bootstrap the
   first admin as described above).

CLI alternative: `npx vercel` from `backend/` (first run links the project),
then `npx vercel env add <NAME> production` per variable, then `npx vercel --prod`.

**Plan notes:** Vercel Hobby covers this workload — every route is a short
Supabase/Squad round-trip (Fluid compute, no idle sleep like Render's free
tier). Max function duration defaults are ample; no websockets or background
jobs in this API.

Health check / liveness: `GET /health`.

## Conventions

- Money is **integer Naira** (`price_naira`, `total_naira`, `paid_naira`) — same as the app.
- Debt payments are an append-only ledger (`debt_payments`); `paid_naira` is updated in the same flow and validated against `total_naira`.
- Product images use `image_uri` (server URL); local `require()` assets stay in the app.

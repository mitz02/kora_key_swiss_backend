#!/usr/bin/env node
/**
 * Simulate a Squad virtual-account credit webhook against the live backend.
 *
 * Signs the payload exactly like verifyWebhookSignature() expects (v2 path:
 * HMAC-SHA512 over six pipe-joined fields) using SQUAD_WEBHOOK_SECRET.
 *
 * Usage:
 *   node scripts/simulate-webhook.mjs                       # ₦2,500 to default VA
 *   node scripts/simulate-webhook.mjs --amount 10000
 *   node scripts/simulate-webhook.mjs --sender "Adaeze Okafor"
 *   node scripts/simulate-webhook.mjs --va 9699229266 --ref MYREF123
 *   node scripts/simulate-webhook.mjs --url http://localhost:3000
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function loadEnv(name) {
  for (const file of ['.env', '.env.local']) {
    const p = path.join(__dirname, '..', file);
    if (!fs.existsSync(p)) continue;
    const m = fs.readFileSync(p, 'utf8').match(new RegExp(`^${name}=(.*)$`, 'm'));
    if (m) return m[1].trim();
  }
  return process.env[name] ?? '';
}

function arg(flag, fallback) {
  const i = process.argv.indexOf(flag);
  return i !== -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
}

const secret = loadEnv('SQUAD_WEBHOOK_SECRET') || loadEnv('SQUAD_SECRET_KEY');
if (!secret) {
  console.error('Missing SQUAD_WEBHOOK_SECRET (or SQUAD_SECRET_KEY) in backend/.env');
  process.exit(1);
}

const baseUrl = arg('--url', 'https://korakey-backend.netlify.app');
const virtualAccount = arg('--va', '9699229266');
const customerIdentifier = arg('--customer-id', 'KKC9EE4BEC909B');
const amount = arg('--amount', '2000');
const sender = arg('--sender', 'Adaeze Okafor');
const reference = arg('--ref', `SIM${Date.now()}${crypto.randomBytes(3).toString('hex').toUpperCase()}`);

const payload = {
  event: 'virtualaccount.transaction',
  transaction_reference: reference,
  virtual_account_number: virtualAccount,
  principal_amount: amount,
  settled_amount: amount,
  fee_charged: '0',
  customer_identifier: customerIdentifier,
  sender_name: sender,
  currency: 'NGN',
  channel: 'virtual-account',
  remarks: 'Simulated incoming payment',
  transaction_indicator: 'C',
  version: 'v2',
};

// Mirror of verifyWebhookSignature() v2 path in src/lib/squad.ts.
const signedFields = [
  payload.transaction_reference,
  payload.virtual_account_number,
  payload.currency,
  payload.principal_amount,
  payload.settled_amount,
  payload.customer_identifier,
].join('|');
const signature = crypto.createHmac('sha512', secret).update(signedFields).digest('hex');

const url = `${baseUrl.replace(/\/$/, '')}/api/payments/webhooks/squad`;
console.log(`POST ${url}`);
console.log(`ref=${reference}  va=${virtualAccount}  amount=₦${amount}  sender=${sender}`);

try {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-squad-signature': signature },
    body: JSON.stringify(payload),
  });
  const text = await res.text();
  console.log(`\nHTTP ${res.status}`);
  try {
    console.log(JSON.stringify(JSON.parse(text), null, 2));
  } catch {
    console.log(text);
  }
  process.exit(res.ok ? 0 : 1);
} catch (e) {
  console.error(`Request failed: ${e.message}`);
  process.exit(1);
}

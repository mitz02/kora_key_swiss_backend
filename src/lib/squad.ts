import crypto from 'node:crypto';
import { config } from '../config.js';

export interface SquadResponse<T = unknown> {
  status?: number;
  success: boolean;
  message: string;
  data: T;
}

export interface CreateVirtualAccountInput {
  firstName: string;
  lastName: string;
  middleName?: string;
  mobileNum: string;
  dob: string;
  email: string;
  bvn: string;
  gender: '1' | '2';
  address: string;
  customerIdentifier: string;
  beneficiaryAccount: string;
}

export interface VirtualAccountData {
  first_name: string;
  last_name: string;
  bank_code: string;
  virtual_account_number: string;
  beneficiary_account: string | null;
  customer_identifier: string;
  created_at: string;
  updated_at: string;
}

export interface AccountLookupResult {
  account_name: string;
  account_number: string;
}

export interface TransferInput {
  transactionReference: string;
  amountKobo: number;
  bankCode: string;
  accountNumber: string;
  accountName: string;
  remark: string;
  currencyId?: string;
}

export interface TransferData {
  transaction_reference: string;
  response_description: string;
  currency_id: string;
  amount: string;
  nip_transaction_reference?: string;
  account_number: string;
  account_name: string;
  destination_institution_name?: string;
}

function authHeaders(): Record<string, string> {
  if (!config.squad.secretKey) {
    throw new Error('SQUAD_SECRET_KEY is not configured');
  }
  return {
    Authorization: `Bearer ${config.squad.secretKey}`,
    'Content-Type': 'application/json',
  };
}

async function squadFetch<T>(
  path: string,
  init?: { method?: string; body?: unknown },
): Promise<SquadResponse<T>> {
  const url = `${config.squad.baseUrl}${path}`;
  const res = await fetch(url, {
    method: init?.method ?? 'GET',
    headers: authHeaders(),
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
  });

  let json: SquadResponse<T>;
  try {
    json = (await res.json()) as SquadResponse<T>;
  } catch {
    return { success: false, message: `Squad returned non-JSON (HTTP ${res.status})`, data: null as T };
  }

  if (!res.ok && json.success !== true) {
    return {
      ...json,
      status: json.status ?? res.status,
      success: false,
      message: json.message || `Squad error HTTP ${res.status}`,
    };
  }
  return json;
}

/** B2C virtual account creation (Squad docs: Customer Model). */
export async function createVirtualAccount(
  input: CreateVirtualAccountInput,
): Promise<SquadResponse<VirtualAccountData>> {
  return squadFetch<VirtualAccountData>('/virtual-account', {
    method: 'POST',
    body: {
      customer_identifier: input.customerIdentifier,
      first_name: input.firstName,
      last_name: input.lastName,
      ...(input.middleName ? { middle_name: input.middleName } : {}),
      mobile_num: input.mobileNum,
      email: input.email,
      bvn: input.bvn,
      dob: input.dob,
      address: input.address,
      gender: input.gender,
      beneficiary_account: input.beneficiaryAccount,
    },
  });
}

/** Resolve recipient account name before transferring. */
export async function lookupAccount(
  bankCode: string,
  accountNumber: string,
): Promise<SquadResponse<AccountLookupResult>> {
  return squadFetch<AccountLookupResult>('/payout/account/lookup', {
    method: 'POST',
    body: { bank_code: bankCode, account_number: accountNumber },
  });
}

/**
 * Move funds from Squad ledger to a bank account.
 * Amount is in Kobo. transactionReference must include the merchant id prefix.
 */
export async function createTransfer(
  input: TransferInput,
): Promise<SquadResponse<TransferData>> {
  const reference = buildTransferReference(input.transactionReference);
  return squadFetch<TransferData>('/payout/transfer', {
    method: 'POST',
    body: {
      transaction_reference: reference,
      amount: String(input.amountKobo),
      bank_code: input.bankCode,
      account_number: input.accountNumber,
      account_name: input.accountName,
      currency_id: input.currencyId ?? 'NGN',
      remark: input.remark,
    },
  });
}

/** Re-query a transfer by our reference (merchant-prefixed). */
export async function requeryTransfer(
  reference: string,
): Promise<SquadResponse<TransferData & { response_code?: string }>> {
  return squadFetch<TransferData & { response_code?: string }>('/payout/requery', {
    method: 'POST',
    body: { transaction_reference: reference },
  });
}

/** Prefix bare refs with merchant id — required by Squad. */
export function buildTransferReference(bareRef: string): string {
  const merchantId = config.squad.merchantId;
  if (!merchantId) return bareRef;
  if (bareRef.startsWith(`${merchantId}_`)) return bareRef;
  return `${merchantId}_${bareRef}`;
}

export function stripMerchantPrefix(reference: string): string {
  const merchantId = config.squad.merchantId;
  if (merchantId && reference.startsWith(`${merchantId}_`)) {
    return reference.slice(merchantId.length + 1);
  }
  return reference;
}

/**
 * Verify Squad webhook x-squad-signature.
 * v2/v3: HMAC-SHA512 over pipe-joined six fields.
 * v1: HMAC-SHA512 over JSON.stringify(body).
 */
export function verifyWebhookSignature(
  body: unknown,
  signature: string | undefined,
): boolean {
  if (!signature || !config.squad.webhookSecret) return false;
  const secret = config.squad.webhookSecret;
  const payload = body as Record<string, unknown> | null;
  if (!payload || typeof payload !== 'object') return false;

  const version = typeof payload.version === 'string' ? payload.version : '';
  let expected: string;

  if (version === 'v2' || version === 'v3' || payload.virtual_account_number) {
    const fields = [
      String(payload.transaction_reference ?? ''),
      String(payload.virtual_account_number ?? ''),
      String(payload.currency ?? ''),
      String(payload.principal_amount ?? ''),
      String(payload.settled_amount ?? ''),
      String(payload.customer_identifier ?? ''),
    ].join('|');
    expected = crypto.createHmac('sha512', secret).update(fields).digest('hex');
    if (timingSafeEqualHex(expected, signature)) return true;
  }

  expected = crypto.createHmac('sha512', secret).update(JSON.stringify(payload)).digest('hex');
  return timingSafeEqualHex(expected, signature);
}

function timingSafeEqualHex(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'hex');
  const bufB = Buffer.from(b, 'hex');
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/** Generate a stable customer identifier for a vendor's virtual account. */
export function buildCustomerIdentifier(vendorId: string): string {
  const short = vendorId.replace(/-/g, '').slice(0, 12).toUpperCase();
  return `KK${short}`;
}

/** Bare transfer ref stored locally (without merchant prefix). */
export function newBareTransferRef(): string {
  return `TX${Date.now()}${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
}

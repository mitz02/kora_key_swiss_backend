import { Router } from 'express';
import { z } from 'zod';
import { clientForRequest, serviceClient } from '../lib/supabase.js';
import { requireAuth, type AuthedRequest } from '../middleware/auth.js';
import {
  buildCustomerIdentifier,
  createTransfer,
  createVirtualAccount,
  lookupAccount,
  newBareTransferRef,
  requeryTransfer,
  verifyWebhookSignature,
  type TransferData,
} from '../lib/squad.js';
import { config } from '../config.js';
import { sendVendorPush } from '../lib/push.js';

export const paymentsRouter = Router();

// ---------------------------------------------------------------------------
// Schemas
// ---------------------------------------------------------------------------

const createVirtualAccountSchema = z.object({
  firstName: z.string().min(1).max(100),
  lastName: z.string().min(1).max(100),
  middleName: z.string().max(100).optional(),
  mobileNum: z
    .string()
    .regex(/^0\d{10}$/, 'Phone must be 11 digits starting with 0'),
  dob: z.string().regex(/^\d{2}\/\d{2}\/\d{4}$/, 'DOB must be mm/dd/yyyy'),
  email: z.string().email(),
  bvn: z.string().regex(/^\d{11}$/, 'BVN must be 11 digits'),
  gender: z.enum(['1', '2']),
  address: z.string().min(1).max(300),
  beneficiaryAccount: z
    .string()
    .optional()
    .or(z.literal('')),
});

const transferSchema = z.object({
  amountNaira: z.number().int().positive().max(100_000_000),
  bankCode: z.string().min(1).max(10),
  accountNumber: z.string().regex(/^\d{10}$/, 'Account number must be 10 digits'),
  remark: z.string().min(1).max(100).optional(),
  /** Optional: confirm recipient name from lookup (recommended). */
  accountName: z.string().min(1).optional(),
});

const lookupSchema = z.object({
  bankCode: z.string().min(1).max(10),
  accountNumber: z.string().regex(/^\d{10}$/, 'Account number must be 10 digits'),
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function nairaToKobo(naira: number): number {
  return Math.round(naira * 100);
}

function koboToNaira(kobo: number | null | undefined): number {
  return Math.round((kobo ?? 0) / 100);
}

async function ensureWallet(service: ReturnType<typeof serviceClient>, vendorId: string) {
  const { data, error } = await service
    .from('wallets')
    .upsert({ vendor_id: vendorId, balance_kobo: 0 }, { onConflict: 'vendor_id', ignoreDuplicates: true })
    .select()
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (data) return data;

  const { data: existing, error: readError } = await service
    .from('wallets')
    .select('*')
    .eq('vendor_id', vendorId)
    .single();
  if (readError) throw new Error(readError.message);
  return existing;
}

// ---------------------------------------------------------------------------
// Virtual accounts
// ---------------------------------------------------------------------------

paymentsRouter.use(requireAuth);

/** GET /api/payments/virtual-accounts — list (at most one per vendor today) */
paymentsRouter.get('/virtual-accounts', async (req: AuthedRequest, res) => {
  const supabase = clientForRequest(req.header('authorization'));
  const { data, error } = await supabase
    .from('virtual_accounts')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) return res.status(500).json({ error: error.message });
  res.json({
    virtualAccounts: (data ?? []).map((row) => ({
      id: row.id,
      customerIdentifier: row.customer_identifier,
      virtualAccountNumber: row.virtual_account_number,
      bankCode: row.bank_code,
      beneficiaryAccount: row.beneficiary_account,
      firstName: row.first_name,
      lastName: row.last_name,
      email: row.email,
      phone: row.phone,
      status: row.status,
      createdAt: row.created_at,
    })),
  });
});

/** POST /api/payments/virtual-accounts — create via Squad */
paymentsRouter.post('/virtual-accounts', async (req: AuthedRequest, res) => {
  if (!config.squad.secretKey) {
    return res.status(503).json({ error: 'Payments not configured (missing SQUAD_SECRET_KEY)' });
  }

  const parsed = createVirtualAccountSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const body = parsed.data;

  const supabase = clientForRequest(req.header('authorization'));
  const { data: existing } = await supabase
    .from('virtual_accounts')
    .select('id, virtual_account_number')
    .eq('vendor_id', req.userId)
    .maybeSingle();

  if (existing) {
    return res.status(409).json({
      error: 'Virtual account already exists',
      virtualAccountNumber: existing.virtual_account_number,
    });
  }

  const beneficiary =
    body.beneficiaryAccount || config.squad.beneficiaryAccount;
  if (!beneficiary) {
    return res.status(400).json({
      error: 'beneficiaryAccount is required (or set SQUAD_BENEFICIARY_ACCOUNT)',
    });
  }

  const customerIdentifier = buildCustomerIdentifier(req.userId!);

  const squad = await createVirtualAccount({
    firstName: body.firstName,
    lastName: body.lastName,
    middleName: body.middleName,
    mobileNum: body.mobileNum,
    dob: body.dob,
    email: body.email,
    bvn: body.bvn,
    gender: body.gender,
    address: body.address,
    customerIdentifier,
    beneficiaryAccount: beneficiary,
  });

  if (!squad.success || !squad.data?.virtual_account_number) {
    return res.status(502).json({
      error: squad.message || 'Failed to create virtual account with Squad',
      details: squad,
    });
  }

  const { data, error } = await supabase
    .from('virtual_accounts')
    .insert({
      vendor_id: req.userId,
      customer_identifier: customerIdentifier,
      virtual_account_number: squad.data.virtual_account_number,
      bank_code: squad.data.bank_code || '058',
      beneficiary_account: squad.data.beneficiary_account ?? beneficiary,
      first_name: body.firstName,
      last_name: body.lastName,
      middle_name: body.middleName ?? '',
      email: body.email,
      phone: body.mobileNum,
      address: body.address,
      dob: body.dob,
      gender: body.gender,
      bvn: body.bvn,
      status: 'active',
    })
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });

  res.status(201).json({
    virtualAccount: {
      id: data.id,
      customerIdentifier: data.customer_identifier,
      virtualAccountNumber: data.virtual_account_number,
      bankCode: data.bank_code,
      beneficiaryAccount: data.beneficiary_account,
      status: data.status,
      createdAt: data.created_at,
    },
  });
});

// ---------------------------------------------------------------------------
// Wallet
// ---------------------------------------------------------------------------

/** GET /api/payments/balance — wallet balance */
paymentsRouter.get('/balance', async (req: AuthedRequest, res) => {
  try {
    const service = serviceClient();
    const wallet = await ensureWallet(service, req.userId!);
    res.json({
      balanceKobo: wallet.balance_kobo,
      balanceNaira: koboToNaira(wallet.balance_kobo),
      currency: wallet.currency,
      updatedAt: wallet.updated_at,
    });
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : 'Failed to load balance' });
  }
});

// ---------------------------------------------------------------------------
// Account lookup (for send-money UX)
// ---------------------------------------------------------------------------

paymentsRouter.post('/lookup', async (req: AuthedRequest, res) => {
  if (!config.squad.secretKey) {
    return res.status(503).json({ error: 'Payments not configured' });
  }

  const parsed = lookupSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  const result = await lookupAccount(parsed.data.bankCode, parsed.data.accountNumber);
  if (!result.success) {
    return res.status(502).json({ error: result.message || 'Account lookup failed' });
  }
  res.json({ account: result.data });
});

// ---------------------------------------------------------------------------
// Send money (transfers)
// ---------------------------------------------------------------------------

/** POST /api/payments/transfers — send money to a bank account */
paymentsRouter.post('/transfers', async (req: AuthedRequest, res) => {
  if (!config.squad.secretKey) {
    return res.status(503).json({ error: 'Payments not configured' });
  }

  const parsed = transferSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const body = parsed.data;
  const amountKobo = nairaToKobo(body.amountNaira);
  const vendorId = req.userId!;

  try {
    const service = serviceClient();
    const wallet = await ensureWallet(service, vendorId);

    if (wallet.balance_kobo < amountKobo) {
      return res.status(402).json({
        error: 'Insufficient wallet balance',
        balanceNaira: koboToNaira(wallet.balance_kobo),
        requiredNaira: body.amountNaira,
      });
    }

    // Resolve recipient name unless the client already looked it up.
    let accountName = body.accountName;
    if (!accountName) {
      const lookup = await lookupAccount(body.bankCode, body.accountNumber);
      if (!lookup.success || !lookup.data?.account_name) {
        return res.status(422).json({
          error: lookup.message || 'Could not resolve account name — call /lookup first',
        });
      }
      accountName = lookup.data.account_name;
    }

    const bareRef = newBareTransferRef();
    const reference = config.squad.merchantId
      ? `${config.squad.merchantId}_${bareRef}`
      : bareRef;

    // Record pending debit first (idempotent via unique reference).
    const { data: txn, error: insertError } = await service
      .from('payment_transactions')
      .insert({
        vendor_id: vendorId,
        type: 'debit',
        status: 'pending',
        transaction_reference: reference,
        amount_kobo: amountKobo,
        fee_kobo: 0,
        currency: 'NGN',
        channel: 'transfer',
        direction: 'outbound',
        counterparty_name: accountName,
        counterparty_account: body.accountNumber,
        counterparty_bank_code: body.bankCode,
        remark: body.remark ?? null,
        raw_payload: { bareRef },
      })
      .select()
      .single();

    if (insertError) {
      if (insertError.code === '23505') {
        return res.status(409).json({ error: 'Duplicate transfer reference' });
      }
      return res.status(500).json({ error: insertError.message });
    }

    const squad = await createTransfer({
      transactionReference: bareRef,
      amountKobo,
      bankCode: body.bankCode,
      accountNumber: body.accountNumber,
      accountName,
      remark: body.remark || `KoraKey ${bareRef}`,
    });

    const nipRef = squad.data?.nip_transaction_reference;
    const httpStatus = squad.status;
    const approved =
      squad.success &&
      (httpStatus === 200 || httpStatus === undefined) &&
      Boolean(nipRef || squad.data?.transaction_reference);
    // 424 = timeout/failed → re-query later; leave pending (no wallet debit).
    const ambiguous = httpStatus === 424 || (!squad.success && !httpStatus);

    if (approved) {
      // Debit wallet only after Squad accepts the transfer.
      const { data: updatedWallet, error: debitError } = await service
        .from('wallets')
        .update({
          balance_kobo: wallet.balance_kobo - amountKobo,
          updated_at: new Date().toISOString(),
        })
        .eq('vendor_id', vendorId)
        .eq('balance_kobo', wallet.balance_kobo)
        .select()
        .maybeSingle();

      if (debitError || !updatedWallet) {
        // Wallet moved under us or update failed — re-query path will reconcile.
        await service
          .from('payment_transactions')
          .update({
            status: 'pending',
            nip_transaction_ref: nipRef ?? null,
            raw_payload: { bareRef, squad },
          })
          .eq('id', txn.id);
        return res.status(409).json({
          error: 'Wallet balance changed during transfer — re-query to reconcile',
          transactionReference: reference,
        });
      }

      const { data: completed } = await service
        .from('payment_transactions')
        .update({
          status: 'success',
          nip_transaction_ref: nipRef ?? null,
          raw_payload: { bareRef, squad },
        })
        .eq('id', txn.id)
        .select()
        .single();

      return res.status(201).json({
        transfer: mapTxn(completed ?? txn),
        balanceNaira: koboToNaira(updatedWallet.balance_kobo),
        squad: squad.data,
      });
    }

    if (ambiguous) {
      await service
        .from('payment_transactions')
        .update({
          status: 'pending',
          nip_transaction_ref: nipRef ?? null,
          raw_payload: { bareRef, squad },
        })
        .eq('id', txn.id);

      return res.status(202).json({
        transfer: mapTxn(txn),
        transactionReference: reference,
        message: 'Transfer pending confirmation — call requery',
        squad: squad.data ?? null,
      });
    }

    // Squad rejected — mark failed, no wallet change.
    await service
      .from('payment_transactions')
      .update({
        status: 'failed',
        raw_payload: { bareRef, squad },
      })
      .eq('id', txn.id);

    return res.status(502).json({
      error: squad.message || 'Transfer failed',
      transactionReference: reference,
      details: squad.data ?? null,
    });
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : 'Transfer failed' });
  }
});

/** GET /api/payments/transfers — outbound transfer history */
paymentsRouter.get('/transfers', async (req: AuthedRequest, res) => {
  const supabase = clientForRequest(req.header('authorization'));
  const { data, error } = await supabase
    .from('payment_transactions')
    .select('*')
    .eq('type', 'debit')
    .order('created_at', { ascending: false })
    .limit(100);

  if (error) return res.status(500).json({ error: error.message });
  res.json({ transfers: (data ?? []).map(mapTxn) });
});

/**
 * POST /api/payments/transfers/:reference/requery — re-query Squad status.
 * Body may pass bareRef or the merchant-prefixed reference.
 */
paymentsRouter.post('/transfers/:reference/requery', async (req: AuthedRequest, res) => {
  if (!config.squad.secretKey) {
    return res.status(503).json({ error: 'Payments not configured' });
  }

  const supabase = clientForRequest(req.header('authorization'));
  const refParam = decodeURIComponent(req.params.reference);

  const { data: txn, error } = await supabase
    .from('payment_transactions')
    .select('*')
    .eq('type', 'debit')
    .or(`transaction_reference.eq.${refParam},transaction_reference.eq.${config.squad.merchantId}_${refParam}`)
    .maybeSingle();

  if (error) return res.status(500).json({ error: error.message });
  if (!txn) return res.status(404).json({ error: 'Transfer not found' });
  if (txn.status === 'success' || txn.status === 'failed' || txn.status === 'reversed') {
    return res.json({ transfer: mapTxn(txn), alreadyFinal: true });
  }

  const squad = await requeryTransfer(txn.transaction_reference);
  if (!squad.success) {
    return res.status(502).json({ error: squad.message || 'Re-query failed', details: squad });
  }

  const service = serviceClient();
  const code = squad.data?.response_code;
  const description = (squad.data?.response_description ?? '').toLowerCase();
  const nowSuccess =
    code === '000' ||
    description.includes('success') ||
    description.includes('approved');

  // Only pending → success debits the wallet (failed/reversed already returned above).
  if (nowSuccess && txn.status === 'pending') {
    const amountKobo = Number(txn.amount_kobo);
    const { data: wallet } = await service
      .from('wallets')
      .select('balance_kobo')
      .eq('vendor_id', txn.vendor_id)
      .maybeSingle();

    if (wallet && wallet.balance_kobo >= amountKobo) {
      await service
        .from('wallets')
        .update({ balance_kobo: wallet.balance_kobo - amountKobo })
        .eq('vendor_id', txn.vendor_id)
        .eq('balance_kobo', wallet.balance_kobo);
    }

    const { data: updated } = await service
      .from('payment_transactions')
      .update({
        status: 'success',
        nip_transaction_ref: squad.data?.nip_transaction_reference ?? txn.nip_transaction_ref,
        raw_payload: { ...(txn.raw_payload ?? {}), requery: squad.data },
      })
      .eq('id', txn.id)
      .eq('status', 'pending')
      .select()
      .maybeSingle();

    return res.json({ transfer: mapTxn(updated ?? txn), squad: squad.data });
  }

  if (description.includes('fail') || description.includes('revers')) {
    await service
      .from('payment_transactions')
      .update({
        status: description.includes('revers') ? 'reversed' : 'failed',
        raw_payload: { ...(txn.raw_payload ?? {}), requery: squad.data },
      })
      .eq('id', txn.id)
      .eq('status', 'pending');
  } else {
    // Still pending — refresh payload only.
    await service
      .from('payment_transactions')
      .update({ raw_payload: { ...(txn.raw_payload ?? {}), requery: squad.data } })
      .eq('id', txn.id)
      .eq('status', 'pending');
  }

  const { data: fresh } = await supabase
    .from('payment_transactions')
    .select('*')
    .eq('id', txn.id)
    .single();

  res.json({ transfer: mapTxn(fresh ?? txn), squad: squad.data });
});

// ---------------------------------------------------------------------------
// Transactions (receive + send history)
// ---------------------------------------------------------------------------

paymentsRouter.get('/transactions', async (req: AuthedRequest, res) => {
  const supabase = clientForRequest(req.header('authorization'));
  const type = req.query.type;
  let query = supabase
    .from('payment_transactions')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(100);

  if (type === 'credit' || type === 'debit') {
    query = query.eq('type', type);
  }

  const { data, error } = await query;
  if (error) return res.status(500).json({ error: error.message });
  res.json({ transactions: (data ?? []).map(mapTxn) });
});

// ---------------------------------------------------------------------------
// Webhook — receives money into virtual accounts (no JWT; signature-checked)
// ---------------------------------------------------------------------------

export const paymentsWebhookRouter = Router();

type WebhookOutcome =
  | 'credited'
  | 'already_processed'
  | 'unmatched'
  | 'invalid_signature'
  | 'missing_reference'
  | 'ignored_non_credit'
  | 'invalid_amount'
  | 'error';

/** Best-effort webhook event log — never throws, never blocks the response. */
async function logWebhookEvent(entry: {
  event: string;
  signatureValid: boolean;
  outcome: WebhookOutcome;
  reference?: string;
  payload?: unknown;
  errorMessage?: string;
}): Promise<void> {
  try {
    await serviceClient().from('webhook_events').insert({
      event: entry.event,
      signature_valid: entry.signatureValid,
      outcome: entry.outcome,
      transaction_reference: entry.reference ?? null,
      payload: (entry.payload ?? {}) as Record<string, unknown>,
      error_message: entry.errorMessage ?? null,
    });
  } catch {
    // monitoring only — never fail the webhook
  }
}

/**
 * POST /api/payments/webhooks/squad
 * Configure this URL in Squad Dashboard → Profile → API & Webhook.
 * Set SQUAD_WEBHOOK_SECRET (or SQUAD_SECRET_KEY) for HMAC validation.
 */

/** GET — reachability ping when the URL is pasted into Squad's dashboard. */
paymentsWebhookRouter.get('/squad', (_req, res) => {
  res.json({
    response_code: 200,
    response_description: 'KoraKey Squad webhook endpoint is live',
  });
});

paymentsWebhookRouter.post('/squad', async (req, res) => {
  const signature = req.header('x-squad-signature') ?? undefined;
  const body = req.body;

  if (!verifyWebhookSignature(body, signature)) {
    // Still 400 so Squad logs it; do not credit.
    await logWebhookEvent({
      event: (body as { event?: string })?.event ?? 'unknown',
      signatureValid: false,
      outcome: 'invalid_signature',
      reference: (body as { transaction_reference?: string })?.transaction_reference,
      payload: body,
      errorMessage: 'Invalid signature',
    });
    return res.status(400).json({
      response_code: 400,
      transaction_reference: (body as { transaction_reference?: string })?.transaction_reference ?? '',
      response_description: 'Invalid signature',
    });
  }

  const payload = body as {
    event?: string;
    transaction_reference?: string;
    virtual_account_number?: string;
    principal_amount?: string;
    settled_amount?: string;
    fee_charged?: string;
    customer_identifier?: string;
    sender_name?: string;
    currency?: string;
    channel?: string;
    remarks?: string;
    transaction_indicator?: string;
  };

  const eventName = payload.event ?? 'unknown';
  const reference = payload.transaction_reference;
  if (!reference) {
    await logWebhookEvent({
      event: eventName,
      signatureValid: true,
      outcome: 'missing_reference',
      payload,
      errorMessage: 'Missing transaction_reference',
    });
    return res.status(400).json({
      response_code: 400,
      transaction_reference: '',
      response_description: 'Missing transaction_reference',
    });
  }

  // Only credit inbound (C) virtual-account events.
  if (payload.transaction_indicator && payload.transaction_indicator !== 'C') {
    await logWebhookEvent({
      event: eventName,
      signatureValid: true,
      outcome: 'ignored_non_credit',
      reference,
      payload,
    });
    return res.status(200).json({
      response_code: 200,
      transaction_reference: reference,
      response_description: 'Ignored non-credit event',
    });
  }

  try {
    const service = serviceClient();

    // Idempotency: unique constraint on transaction_reference.
    const { data: already } = await service
      .from('payment_transactions')
      .select('id')
      .eq('transaction_reference', reference)
      .maybeSingle();

    if (already) {
      await logWebhookEvent({
        event: eventName,
        signatureValid: true,
        outcome: 'already_processed',
        reference,
        payload,
      });
      return res.status(200).json({
        response_code: 200,
        transaction_reference: reference,
        response_description: 'Already processed',
      });
    }

    // Resolve owning virtual account → vendor.
    let vendorId: string | null = null;
    if (payload.virtual_account_number) {
      const { data: va } = await service
        .from('virtual_accounts')
        .select('vendor_id')
        .eq('virtual_account_number', payload.virtual_account_number)
        .maybeSingle();
      vendorId = va?.vendor_id ?? null;
    }
    if (!vendorId && payload.customer_identifier) {
      const { data: va } = await service
        .from('virtual_accounts')
        .select('vendor_id')
        .eq('customer_identifier', payload.customer_identifier)
        .maybeSingle();
      vendorId = va?.vendor_id ?? null;
    }

    if (!vendorId) {
      await logWebhookEvent({
        event: eventName,
        signatureValid: true,
        outcome: 'unmatched',
        reference,
        payload,
        errorMessage: 'No virtual account for payload',
      });
      return res.status(404).json({
        response_code: 400,
        transaction_reference: reference,
        response_description: 'No virtual account for payload',
      });
    }

    const principalNaira = Number.parseFloat(payload.principal_amount ?? '0');
    const settledNaira = Number.parseFloat(payload.settled_amount ?? String(principalNaira));
    const feeNaira = Number.parseFloat(payload.fee_charged ?? '0');
    if (!Number.isFinite(principalNaira) || principalNaira <= 0) {
      await logWebhookEvent({
        event: eventName,
        signatureValid: true,
        outcome: 'invalid_amount',
        reference,
        payload,
        errorMessage: 'Invalid amount',
      });
      return res.status(400).json({
        response_code: 400,
        transaction_reference: reference,
        response_description: 'Invalid amount',
      });
    }

    const amountKobo = nairaToKobo(principalNaira);
    const settledKobo = nairaToKobo(settledNaira);
    const feeKobo = nairaToKobo(feeNaira);

    const { data: applied, error: applyError } = await service.rpc('apply_inbound_payment', {
      p_vendor_id: vendorId,
      p_reference: reference,
      p_amount_kobo: amountKobo,
      p_settled_kobo: settledKobo,
      p_fee_kobo: feeKobo,
      p_payload: payload as Record<string, unknown>,
    });

    if (applyError) {
      await logWebhookEvent({
        event: eventName,
        signatureValid: true,
        outcome: 'error',
        reference,
        payload,
        errorMessage: applyError.message,
      });
      return res.status(500).json({
        response_code: 500,
        transaction_reference: reference,
        response_description: applyError.message,
      });
    }

    const row = Array.isArray(applied) ? applied[0] : applied;
    const alreadyProcessed = Boolean(row?.already_processed);

    await logWebhookEvent({
      event: eventName,
      signatureValid: true,
      outcome: alreadyProcessed ? 'already_processed' : 'credited',
      reference,
      payload,
    });

    if (!alreadyProcessed) {
      // Best-effort, but awaited: a floating promise is killed when the
      // serverless invocation returns, so the push would silently never send.
      // sendVendorPush never throws.
      await sendVendorPush(
        vendorId,
        'Payment received',
        `NGN ${principalNaira.toLocaleString('en-NG')} credited to your wallet`,
        {
          type: 'payment',
          id: reference,
          amountNaira: String(principalNaira),
          sender: payload.sender_name ?? '',
        },
      );
    }

    return res.status(200).json({
      response_code: 200,
      transaction_reference: reference,
      response_description: alreadyProcessed ? 'Already processed' : 'Success',
      wallet_balance_kobo: row?.wallet_balance_kobo ?? null,
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : 'System malfunction';
    await logWebhookEvent({
      event: eventName,
      signatureValid: true,
      outcome: 'error',
      reference,
      payload,
      errorMessage: message,
    });
    return res.status(500).json({
      response_code: 500,
      transaction_reference: reference ?? '',
      response_description: message,
    });
  }
});

// ---------------------------------------------------------------------------
// Mapping
// ---------------------------------------------------------------------------

function mapTxn(row: Record<string, unknown>) {
  return {
    id: row.id,
    type: row.type,
    status: row.status,
    transactionReference: row.transaction_reference,
    amountNaira: koboToNaira(row.amount_kobo as number),
    amountKobo: row.amount_kobo,
    settledNaira: koboToNaira(row.settled_kobo as number | null),
    feeNaira: koboToNaira(row.fee_kobo as number),
    currency: row.currency,
    channel: row.channel,
    direction: row.direction,
    virtualAccountNumber: row.virtual_account_number,
    counterpartyName: row.counterparty_name,
    counterpartyAccount: row.counterparty_account,
    counterpartyBankCode: row.counterparty_bank_code,
    remark: row.remark,
    nipTransactionRef: row.nip_transaction_ref,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

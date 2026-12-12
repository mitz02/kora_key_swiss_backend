import { Router } from 'express';
import { z } from 'zod';
import { serviceClient } from '../lib/supabase.js';
import { requireAdmin, type AdminRequest } from '../middleware/admin.js';

export const adminRouter = Router();

adminRouter.use(requireAdmin);

/** Records an admin mutation. Failures never break the main operation. */
async function audit(
  req: AdminRequest,
  action: string,
  entity: string,
  entityId: string | null,
  detail: Record<string, unknown> = {},
) {
  try {
    await serviceClient().from('admin_audit_log').insert({
      admin_id: req.adminId ?? null,
      admin_email: req.adminEmail ?? null,
      action,
      entity,
      entity_id: entityId,
      detail,
    });
  } catch {
    // audit is best-effort
  }
}

// ---------------------------------------------------------------------------
// Overview stats
// ---------------------------------------------------------------------------
adminRouter.get('/stats', async (_req, res) => {
  const svc = serviceClient();
  const headCount = (table: string) =>
    svc.from(table).select('*', { count: 'exact', head: true });
  const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

  const [vendors, disabledVendors, newVendors, products, debts, receipts, replies, admins] =
    await Promise.all([
      headCount('vendors'),
      svc.from('vendors').select('*', { count: 'exact', head: true }).eq('disabled', true),
      svc.from('vendors').select('*', { count: 'exact', head: true }).gte('created_at', sevenDaysAgo),
      headCount('products'),
      headCount('customer_debts'),
      headCount('receipts'),
      headCount('quick_replies'),
      headCount('admins'),
    ]);

  const firstError =
    vendors.error ??
    disabledVendors.error ??
    newVendors.error ??
    products.error ??
    debts.error ??
    receipts.error ??
    replies.error ??
    admins.error;
  if (firstError) return res.status(500).json({ error: firstError.message });

  const [debtRowsResult, volumeRows, walletRows] = await Promise.all([
    svc.from('customer_debts').select('total_naira, paid_naira'),
    svc
      .from('payment_transactions')
      .select('amount_kobo, settled_kobo, status, direction')
      .gte('created_at', thirtyDaysAgo),
    svc.from('wallets').select('balance_kobo'),
  ]);
  const rowsError = debtRowsResult.error ?? volumeRows.error ?? walletRows.error;
  if (rowsError) return res.status(500).json({ error: rowsError.message });

  const outstandingNaira = (debtRowsResult.data ?? []).reduce(
    (sum, row) => sum + (row.total_naira - row.paid_naira),
    0,
  );

  const volumeInKobo = (volumeRows.data ?? [])
    .filter((t) => t.direction === 'inbound' && t.status === 'success')
    .reduce((sum, t) => sum + (t.settled_kobo ?? t.amount_kobo), 0);
  const walletTotalKobo = (walletRows.data ?? []).reduce((sum, w) => sum + w.balance_kobo, 0);

  res.json({
    stats: {
      vendors: vendors.count ?? 0,
      vendorsDisabled: disabledVendors.count ?? 0,
      vendorsNew7d: newVendors.count ?? 0,
      products: products.count ?? 0,
      debts: debts.count ?? 0,
      debtsOutstandingNaira: outstandingNaira,
      receipts: receipts.count ?? 0,
      quickReplies: replies.count ?? 0,
      admins: admins.count ?? 0,
      volume30dNaira: Math.round(volumeInKobo / 100),
      walletTotalNaira: Math.round(walletTotalKobo / 100),
    },
  });
});

// ---------------------------------------------------------------------------
// Vendors (every account on the platform)
// ---------------------------------------------------------------------------
adminRouter.get('/vendors', async (_req, res) => {
  const { data, error } = await serviceClient()
    .from('vendors')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(500);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ vendors: data });
});

const vendorPatchSchema = z.object({
  fullName: z.string().min(1).optional(),
  businessName: z.string().nullable().optional(),
  phone: z.string().nullable().optional(),
  verified: z.boolean().optional(),
  disabled: z.boolean().optional(),
  disabledReason: z.string().max(500).nullable().optional(),
});

adminRouter.patch('/vendors/:id', async (req: AdminRequest, res) => {
  const parsed = vendorPatchSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  const body = parsed.data;
  const { data, error } = await serviceClient()
    .from('vendors')
    .update({
      ...(body.fullName !== undefined && { full_name: body.fullName }),
      ...(body.businessName !== undefined && { business_name: body.businessName }),
      ...(body.phone !== undefined && { phone: body.phone }),
      ...(body.verified !== undefined && { verified: body.verified }),
      ...(body.disabled !== undefined && { disabled: body.disabled }),
      ...(body.disabledReason !== undefined && { disabled_reason: body.disabledReason }),
    })
    .eq('id', req.params.id)
    .select()
    .maybeSingle();

  if (error) return res.status(500).json({ error: error.message });
  if (!data) return res.status(404).json({ error: 'Vendor not found' });

  await audit(req, 'vendor.update', 'vendor', req.params.id, { ...body });
  res.json({ vendor: data });
});

adminRouter.delete('/vendors/:id', async (req: AdminRequest, res) => {
  const svc = serviceClient();
  const { data: vendor } = await svc
    .from('vendors')
    .select('kora_id, business_name')
    .eq('id', req.params.id)
    .maybeSingle();
  if (!vendor) return res.status(404).json({ error: 'Vendor not found' });

  const { error } = await svc.auth.admin.deleteUser(req.params.id);
  if (error) return res.status(500).json({ error: error.message });

  await audit(req, 'vendor.delete', 'vendor', req.params.id, {
    koraId: vendor.kora_id,
    businessName: vendor.business_name,
  });
  res.status(204).end();
});

// ---------------------------------------------------------------------------
// Products (cross-vendor)
// ---------------------------------------------------------------------------
const productPatchSchema = z.object({
  name: z.string().min(1).optional(),
  priceNaira: z.number().int().nonnegative().optional(),
  category: z.enum(['Bags', 'Accessories', 'Footwear', 'Electronics', 'Fabrics']).optional(),
  availability: z.enum(['In Stock', 'Low Stock', 'Out of Stock']).optional(),
  stockCount: z.number().int().nonnegative().optional(),
  description: z.string().optional(),
  sku: z.string().optional(),
  imageUri: z.string().url().nullable().optional(),
  variants: z.array(z.string()).optional(),
});

adminRouter.get('/products', async (_req, res) => {
  const { data, error } = await serviceClient()
    .from('products')
    .select('*, vendors(kora_id, business_name)')
    .order('created_at', { ascending: false })
    .limit(500);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ products: data });
});

adminRouter.put('/products/:id', async (req: AdminRequest, res) => {
  const parsed = productPatchSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  const body = parsed.data;
  const { data, error } = await serviceClient()
    .from('products')
    .update({
      ...(body.name !== undefined && { name: body.name }),
      ...(body.priceNaira !== undefined && { price_naira: body.priceNaira }),
      ...(body.category !== undefined && { category: body.category }),
      ...(body.availability !== undefined && { availability: body.availability }),
      ...(body.stockCount !== undefined && { stock_count: body.stockCount }),
      ...(body.description !== undefined && { description: body.description }),
      ...(body.sku !== undefined && { sku: body.sku }),
      ...(body.imageUri !== undefined && { image_uri: body.imageUri }),
      ...(body.variants !== undefined && { variants: body.variants }),
    })
    .eq('id', req.params.id)
    .select()
    .maybeSingle();

  if (error) return res.status(500).json({ error: error.message });
  if (!data) return res.status(404).json({ error: 'Product not found' });

  await audit(req, 'product.update', 'product', req.params.id, { ...body });
  res.json({ product: data });
});

adminRouter.delete('/products/:id', async (req: AdminRequest, res) => {
  const svc = serviceClient();
  const { data: product } = await svc
    .from('products')
    .select('name')
    .eq('id', req.params.id)
    .maybeSingle();
  if (!product) return res.status(404).json({ error: 'Product not found' });

  const { error } = await svc.from('products').delete().eq('id', req.params.id);
  if (error) return res.status(500).json({ error: error.message });

  await audit(req, 'product.delete', 'product', req.params.id, { name: product.name });
  res.status(204).end();
});

// ---------------------------------------------------------------------------
// Debts (cross-vendor)
// ---------------------------------------------------------------------------
adminRouter.get('/debts', async (_req, res) => {
  const { data, error } = await serviceClient()
    .from('customer_debts')
    .select('*, vendors(kora_id, business_name)')
    .order('created_at', { ascending: false })
    .limit(500);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ debts: data });
});

adminRouter.delete('/debts/:id', async (req: AdminRequest, res) => {
  const svc = serviceClient();
  const { data: debt } = await svc
    .from('customer_debts')
    .select('customer_name, total_naira, paid_naira')
    .eq('id', req.params.id)
    .maybeSingle();
  if (!debt) return res.status(404).json({ error: 'Debt not found' });

  const { error } = await svc.from('customer_debts').delete().eq('id', req.params.id);
  if (error) return res.status(500).json({ error: error.message });

  await audit(req, 'debt.delete', 'debt', req.params.id, { ...debt });
  res.status(204).end();
});

// ---------------------------------------------------------------------------
// Quick replies (cross-vendor)
// ---------------------------------------------------------------------------
const quickReplyPatchSchema = z.object({
  title: z.string().min(1).optional(),
  message: z.string().min(1).optional(),
  category: z.enum(['Sales', 'Payments', 'Delivery', 'Customer Support']).optional(),
  sortOrder: z.number().int().optional(),
});

adminRouter.get('/quick-replies', async (_req, res) => {
  const { data, error } = await serviceClient()
    .from('quick_replies')
    .select('*, vendors(kora_id, business_name)')
    .order('sort_order', { ascending: true })
    .limit(500);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ quickReplies: data });
});

adminRouter.put('/quick-replies/:id', async (req: AdminRequest, res) => {
  const parsed = quickReplyPatchSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  const body = parsed.data;
  const { data, error } = await serviceClient()
    .from('quick_replies')
    .update({
      ...(body.title !== undefined && { title: body.title }),
      ...(body.message !== undefined && { message: body.message }),
      ...(body.category !== undefined && { category: body.category }),
      ...(body.sortOrder !== undefined && { sort_order: body.sortOrder }),
    })
    .eq('id', req.params.id)
    .select()
    .maybeSingle();

  if (error) return res.status(500).json({ error: error.message });
  if (!data) return res.status(404).json({ error: 'Quick reply not found' });

  await audit(req, 'quick_reply.update', 'quick_reply', req.params.id, { ...body });
  res.json({ quickReply: data });
});

adminRouter.delete('/quick-replies/:id', async (req: AdminRequest, res) => {
  const svc = serviceClient();
  const { data: reply } = await svc
    .from('quick_replies')
    .select('title')
    .eq('id', req.params.id)
    .maybeSingle();
  if (!reply) return res.status(404).json({ error: 'Quick reply not found' });

  const { error } = await svc.from('quick_replies').delete().eq('id', req.params.id);
  if (error) return res.status(500).json({ error: error.message });

  await audit(req, 'quick_reply.delete', 'quick_reply', req.params.id, { title: reply.title });
  res.status(204).end();
});

// ---------------------------------------------------------------------------
// App config (feature flags, announcements, AI defaults)
// ---------------------------------------------------------------------------
adminRouter.get('/config', async (_req, res) => {
  const { data, error } = await serviceClient()
    .from('app_config')
    .select('key, value, updated_at')
    .order('key');
  if (error) return res.status(500).json({ error: error.message });

  const config: Record<string, unknown> = {};
  for (const row of data ?? []) config[row.key] = row.value;
  res.json({ config });
});

adminRouter.put('/config/:key', async (req: AdminRequest, res) => {
  if (!('value' in req.body)) {
    return res.status(400).json({ error: 'Body must be { value: ... }' });
  }
  const key = req.params.key;
  if (!/^[a-z0-9_]{1,64}$/.test(key)) {
    return res.status(400).json({ error: 'Invalid config key (a-z, 0-9, _)' });
  }

  const { data, error } = await serviceClient()
    .from('app_config')
    .upsert({ key, value: req.body.value }, { onConflict: 'key' })
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  await audit(req, 'config.update', 'app_config', key, { value: req.body.value });
  res.json({ entry: data });
});

// ---------------------------------------------------------------------------
// Admin roster
// ---------------------------------------------------------------------------
adminRouter.get('/admins', async (_req, res) => {
  const { data, error } = await serviceClient()
    .from('admins')
    .select('*')
    .order('created_at', { ascending: true });
  if (error) return res.status(500).json({ error: error.message });
  res.json({ admins: data });
});

const adminCreateSchema = z.object({
  email: z.string().email(),
  role: z.enum(['owner', 'admin', 'viewer']).default('admin'),
  /** When set and the user does not exist yet, the account is created too. */
  password: z.string().min(8).optional(),
});

async function findAuthUserByEmail(email: string): Promise<string | null> {
  const svc = serviceClient();
  const target = email.toLowerCase();
  for (let page = 1; page <= 10; page++) {
    const { data, error } = await svc.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw new Error(error.message);
    const users = data?.users ?? [];
    const match = users.find((u) => u.email?.toLowerCase() === target);
    if (match) return match.id;
    if (users.length < 1000) break;
  }
  return null;
}

adminRouter.post('/admins', async (req: AdminRequest, res) => {
  const parsed = adminCreateSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });
  const { email, role, password } = parsed.data;

  const svc = serviceClient();
  try {
    let userId = await findAuthUserByEmail(email);
    if (!userId) {
      if (!password) {
        return res.status(404).json({
          error: 'No account with that email — include a password to create one',
        });
      }
      const created = await svc.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
      });
      if (created.error) return res.status(500).json({ error: created.error.message });
      userId = created.data.user.id;
    }

    const { data, error } = await svc
      .from('admins')
      .upsert({ id: userId, email: email.toLowerCase(), role }, { onConflict: 'id' })
      .select()
      .single();
    if (error) return res.status(500).json({ error: error.message });

    await audit(req, 'admin.upsert', 'admin', userId, { email, role });
    res.status(201).json({ admin: data });
  } catch (e) {
    res.status(500).json({ error: e instanceof Error ? e.message : 'Admin creation failed' });
  }
});

adminRouter.delete('/admins/:id', async (req: AdminRequest, res) => {
  const svc = serviceClient();
  const { data: target } = await svc
    .from('admins')
    .select('id, role, email')
    .eq('id', req.params.id)
    .maybeSingle();
  if (!target) return res.status(404).json({ error: 'Admin not found' });

  if (target.role === 'owner') {
    const { count } = await svc
      .from('admins')
      .select('*', { count: 'exact', head: true })
      .eq('role', 'owner');
    if ((count ?? 0) <= 1) {
      return res.status(400).json({ error: 'Cannot remove the last owner' });
    }
  }

  const { error } = await svc.from('admins').delete().eq('id', req.params.id);
  if (error) return res.status(500).json({ error: error.message });

  await audit(req, 'admin.remove', 'admin', req.params.id, { email: target.email });
  res.status(204).end();
});

// ---------------------------------------------------------------------------
// Audit log
// ---------------------------------------------------------------------------
adminRouter.get('/audit-log', async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500);
  const { data, error } = await serviceClient()
    .from('admin_audit_log')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ entries: data });
});

// ---------------------------------------------------------------------------
// Payments — platform-wide visibility (service role, cross-vendor)
// ---------------------------------------------------------------------------

/** GET /api/admin/payments/stats — money at a glance for Overview */
adminRouter.get('/payments/stats', async (_req, res) => {
  const svc = serviceClient();
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

  const [txns30d, allTxns, wallets, webhookEvents] = await Promise.all([
    svc
      .from('payment_transactions')
      .select('amount_kobo, settled_kobo, fee_kobo, status, direction')
      .gte('created_at', thirtyDaysAgo),
    svc.from('payment_transactions').select('status, type'),
    svc.from('wallets').select('balance_kobo'),
    svc.from('webhook_events').select('outcome').gte('created_at', thirtyDaysAgo),
  ]);

  const firstError = txns30d.error ?? allTxns.error ?? wallets.error ?? webhookEvents.error;
  if (firstError) return res.status(500).json({ error: firstError.message });

  const rows30d = txns30d.data ?? [];
  const volumeInKobo = rows30d
    .filter((t) => t.direction === 'inbound' && t.status === 'success')
    .reduce((sum, t) => sum + (t.settled_kobo ?? t.amount_kobo), 0);
  const volumeOutKobo = rows30d
    .filter((t) => t.direction === 'outbound' && t.status === 'success')
    .reduce((sum, t) => sum + t.amount_kobo, 0);
  const feesKobo = rows30d
    .filter((t) => t.status === 'success')
    .reduce((sum, t) => sum + (t.fee_kobo ?? 0), 0);

  const txns = allTxns.data ?? [];
  const byStatus = { pending: 0, success: 0, failed: 0, reversed: 0 };
  for (const t of txns) {
    if (t.status in byStatus) byStatus[t.status as keyof typeof byStatus]++;
  }

  const walletTotalKobo = (wallets.data ?? []).reduce((sum, w) => sum + w.balance_kobo, 0);

  const events = webhookEvents.data ?? [];
  const webhookOk = events.filter(
    (e) => e.outcome === 'credited' || e.outcome === 'already_processed',
  ).length;

  res.json({
    stats: {
      volume30dNaira: Math.round(volumeInKobo / 100),
      volumeOut30dNaira: Math.round(volumeOutKobo / 100),
      fees30dNaira: Math.round(feesKobo / 100),
      transactions: txns.length,
      transactionsPending: byStatus.pending,
      transactionsSuccess: byStatus.success,
      transactionsFailed: byStatus.failed + byStatus.reversed,
      walletTotalNaira: Math.round(walletTotalKobo / 100),
      webhookEvents30d: events.length,
      webhookSuccessRate: events.length ? Math.round((webhookOk / events.length) * 100) : null,
    },
  });
});

/** GET /api/admin/payments/transactions — all vendors, filterable */
adminRouter.get('/payments/transactions', async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500);
  const status = typeof req.query.status === 'string' ? req.query.status : '';
  const type = typeof req.query.type === 'string' ? req.query.type : '';

  let query = serviceClient()
    .from('payment_transactions')
    .select('*, vendors(kora_id, business_name, full_name)')
    .order('created_at', { ascending: false })
    .limit(limit);

  if (status) query = query.eq('status', status);
  if (type === 'credit' || type === 'debit') query = query.eq('type', type);

  const { data, error } = await query;
  if (error) return res.status(500).json({ error: error.message });
  res.json({ transactions: data });
});

/** GET /api/admin/payments/wallets — every wallet with vendor identity */
adminRouter.get('/payments/wallets', async (_req, res) => {
  const { data, error } = await serviceClient()
    .from('wallets')
    .select('*, vendors(kora_id, business_name, full_name)')
    .order('balance_kobo', { ascending: false });
  if (error) return res.status(500).json({ error: error.message });
  res.json({ wallets: data });
});

/** GET /api/admin/payments/virtual-accounts — every VA with vendor identity */
adminRouter.get('/payments/virtual-accounts', async (_req, res) => {
  const { data, error } = await serviceClient()
    .from('virtual_accounts')
    .select('*, vendors(kora_id, business_name, full_name)')
    .order('created_at', { ascending: false })
    .limit(500);
  if (error) return res.status(500).json({ error: error.message });
  res.json({ virtualAccounts: data });
});

/** GET /api/admin/payments/webhook-events — webhook monitor feed */
adminRouter.get('/payments/webhook-events', async (req, res) => {
  const limit = Math.min(Math.max(Number(req.query.limit) || 100, 1), 500);
  const outcome = typeof req.query.outcome === 'string' ? req.query.outcome : '';

  let query = serviceClient()
    .from('webhook_events')
    .select('*')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (outcome) query = query.eq('outcome', outcome);

  const { data, error } = await query;
  if (error) return res.status(500).json({ error: error.message });
  res.json({ events: data });
});

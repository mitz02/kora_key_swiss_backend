import { Router } from 'express';
import { z } from 'zod';
import { clientForRequest } from '../lib/supabase.js';
import { requireAuth, type AuthedRequest } from '../middleware/auth.js';

export const receiptsRouter = Router();

const brandSchema = z.object({
  businessName: z.string().default(''),
  tagline: z.string().default(''),
  phone: z.string().default(''),
  logoUri: z.string().url().nullable().optional(),
  accentColor: z.string().default('#10b981'),
});

const receiptSchema = z.object({
  receiptNo: z.string().min(1),
  customer: z.string().default(''),
  items: z
    .array(
      z.object({
        id: z.string(),
        name: z.string(),
        qty: z.number().int().positive(),
        unitPriceNaira: z.number().int().nonnegative(),
      }),
    )
    .default([]),
  totalNaira: z.number().int().nonnegative().default(0),
  footerNote: z.string().optional(),
});

receiptsRouter.use(requireAuth);

receiptsRouter.get('/brand', async (req: AuthedRequest, res) => {
  const supabase = clientForRequest(req.header('authorization'));
  const { data, error } = await supabase
    .from('receipt_brands')
    .select('*')
    .eq('vendor_id', req.userId)
    .maybeSingle();

  if (error) return res.status(500).json({ error: error.message });
  res.json({ brand: data ?? null });
});

receiptsRouter.put('/brand', async (req: AuthedRequest, res) => {
  const parsed = brandSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  const b = parsed.data;
  const supabase = clientForRequest(req.header('authorization'));
  const { data, error } = await supabase
    .from('receipt_brands')
    .upsert(
      {
        vendor_id: req.userId,
        business_name: b.businessName,
        tagline: b.tagline,
        phone: b.phone,
        logo_uri: b.logoUri ?? null,
        accent_color: b.accentColor,
      },
      { onConflict: 'vendor_id' },
    )
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  res.json({ brand: data });
});

receiptsRouter.get('/', async (req: AuthedRequest, res) => {
  const supabase = clientForRequest(req.header('authorization'));
  const { data, error } = await supabase
    .from('receipts')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) return res.status(500).json({ error: error.message });
  res.json({ receipts: data });
});

receiptsRouter.post('/', async (req: AuthedRequest, res) => {
  const parsed = receiptSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  const body = parsed.data;
  const supabase = clientForRequest(req.header('authorization'));
  const { data, error } = await supabase
    .from('receipts')
    .insert({
      vendor_id: req.userId,
      receipt_no: body.receiptNo,
      customer: body.customer,
      items: body.items,
      total_naira: body.totalNaira,
      footer_note: body.footerNote ?? null,
    })
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json({ receipt: data });
});

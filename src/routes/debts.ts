import { Router } from 'express';
import { z } from 'zod';
import { clientForRequest } from '../lib/supabase.js';
import { requireAuth, type AuthedRequest } from '../middleware/auth.js';

export const debtsRouter = Router();

const debtSchema = z.object({
  customerName: z.string().min(1),
  phone: z.string().optional(),
  itemNote: z.string().default(''),
  totalNaira: z.number().int().nonnegative(),
  paidNaira: z.number().int().nonnegative().default(0),
  dueDate: z.string().optional(),
});

const paymentSchema = z.object({
  amountNaira: z.number().int().positive(),
  note: z.string().optional(),
});

debtsRouter.use(requireAuth);

debtsRouter.get('/', async (req: AuthedRequest, res) => {
  const supabase = clientForRequest(req.header('authorization'));
  const { data, error } = await supabase
    .from('customer_debts')
    .select('*, debt_payments(*)')
    .order('updated_at', { ascending: false });

  if (error) return res.status(500).json({ error: error.message });
  res.json({ debts: data });
});

debtsRouter.post('/', async (req: AuthedRequest, res) => {
  const parsed = debtSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  const body = parsed.data;
  const supabase = clientForRequest(req.header('authorization'));
  const { data, error } = await supabase
    .from('customer_debts')
    .insert({
      vendor_id: req.userId,
      customer_name: body.customerName,
      phone: body.phone ?? null,
      item_note: body.itemNote,
      total_naira: body.totalNaira,
      paid_naira: body.paidNaira,
      due_date: body.dueDate ?? null,
    })
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json({ debt: data });
});

debtsRouter.put('/:id', async (req: AuthedRequest, res) => {
  const parsed = debtSchema.partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  const body = parsed.data;
  const supabase = clientForRequest(req.header('authorization'));
  const { data, error } = await supabase
    .from('customer_debts')
    .update({
      ...(body.customerName !== undefined && { customer_name: body.customerName }),
      ...(body.phone !== undefined && { phone: body.phone }),
      ...(body.itemNote !== undefined && { item_note: body.itemNote }),
      ...(body.totalNaira !== undefined && { total_naira: body.totalNaira }),
      ...(body.paidNaira !== undefined && { paid_naira: body.paidNaira }),
      ...(body.dueDate !== undefined && { due_date: body.dueDate }),
    })
    .eq('id', req.params.id)
    .select()
    .maybeSingle();

  if (error) return res.status(500).json({ error: error.message });
  if (!data) return res.status(404).json({ error: 'Debt not found' });
  res.json({ debt: data });
});

debtsRouter.post('/:id/payments', async (req: AuthedRequest, res) => {
  const parsed = paymentSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  const supabase = clientForRequest(req.header('authorization'));
  const { data: debt, error: debtError } = await supabase
    .from('customer_debts')
    .select('id, total_naira, paid_naira')
    .eq('id', req.params.id)
    .maybeSingle();

  if (debtError) return res.status(500).json({ error: debtError.message });
  if (!debt) return res.status(404).json({ error: 'Debt not found' });

  const newPaid = debt.paid_naira + parsed.data.amountNaira;
  if (newPaid > debt.total_naira) {
    return res.status(409).json({ error: 'Payment exceeds remaining balance' });
  }

  const { error: payError } = await supabase.from('debt_payments').insert({
    debt_id: debt.id,
    amount_naira: parsed.data.amountNaira,
    note: parsed.data.note ?? null,
  });
  if (payError) return res.status(500).json({ error: payError.message });

  const { data, error } = await supabase
    .from('customer_debts')
    .update({ paid_naira: newPaid })
    .eq('id', debt.id)
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json({ debt: data });
});

debtsRouter.delete('/:id', async (req: AuthedRequest, res) => {
  const supabase = clientForRequest(req.header('authorization'));
  const { error } = await supabase.from('customer_debts').delete().eq('id', req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.status(204).end();
});

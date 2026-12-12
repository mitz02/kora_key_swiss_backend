import { Router } from 'express';
import { z } from 'zod';
import { clientForRequest } from '../lib/supabase.js';
import { requireAuth, type AuthedRequest } from '../middleware/auth.js';

export const quickRepliesRouter = Router();

const quickReplySchema = z.object({
  title: z.string().min(1),
  message: z.string().min(1),
  category: z.enum(['Sales', 'Payments', 'Delivery', 'Customer Support']).default('Sales'),
  sortOrder: z.number().int().default(0),
});

quickRepliesRouter.use(requireAuth);

quickRepliesRouter.get('/', async (req: AuthedRequest, res) => {
  const supabase = clientForRequest(req.header('authorization'));
  const { data, error } = await supabase
    .from('quick_replies')
    .select('*')
    .order('sort_order', { ascending: true });

  if (error) return res.status(500).json({ error: error.message });
  res.json({ quickReplies: data });
});

quickRepliesRouter.post('/', async (req: AuthedRequest, res) => {
  const parsed = quickReplySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  const body = parsed.data;
  const supabase = clientForRequest(req.header('authorization'));
  const { data, error } = await supabase
    .from('quick_replies')
    .insert({
      vendor_id: req.userId,
      title: body.title,
      message: body.message,
      category: body.category,
      sort_order: body.sortOrder,
    })
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json({ quickReply: data });
});

quickRepliesRouter.put('/:id', async (req: AuthedRequest, res) => {
  const parsed = quickReplySchema.partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  const body = parsed.data;
  const supabase = clientForRequest(req.header('authorization'));
  const { data, error } = await supabase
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
  res.json({ quickReply: data });
});

quickRepliesRouter.delete('/:id', async (req: AuthedRequest, res) => {
  const supabase = clientForRequest(req.header('authorization'));
  const { error } = await supabase.from('quick_replies').delete().eq('id', req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.status(204).end();
});

import { Router } from 'express';
import { z } from 'zod';
import { clientForRequest } from '../lib/supabase.js';
import { requireAuth, type AuthedRequest } from '../middleware/auth.js';

export const productsRouter = Router();

const productSchema = z.object({
  name: z.string().min(1),
  priceNaira: z.number().int().nonnegative(),
  category: z.enum(['Bags', 'Accessories', 'Footwear', 'Electronics', 'Fabrics']),
  availability: z.enum(['In Stock', 'Low Stock', 'Out of Stock']).default('In Stock'),
  stockCount: z.number().int().nonnegative().default(0),
  description: z.string().default(''),
  sku: z.string().default(''),
  imageUri: z.string().url().nullable().optional(),
  variants: z.array(z.string()).default([]),
});

productsRouter.use(requireAuth);

productsRouter.get('/', async (req: AuthedRequest, res) => {
  const supabase = clientForRequest(req.header('authorization'));
  const { data, error } = await supabase
    .from('products')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) return res.status(500).json({ error: error.message });
  res.json({ products: data });
});

productsRouter.post('/', async (req: AuthedRequest, res) => {
  const parsed = productSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  const body = parsed.data;
  const supabase = clientForRequest(req.header('authorization'));
  const { data, error } = await supabase
    .from('products')
    .insert({
      vendor_id: req.userId,
      name: body.name,
      price_naira: body.priceNaira,
      category: body.category,
      availability: body.availability,
      stock_count: body.stockCount,
      description: body.description,
      sku: body.sku,
      image_uri: body.imageUri ?? null,
      variants: body.variants,
    })
    .select()
    .single();

  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json({ product: data });
});

productsRouter.put('/:id', async (req: AuthedRequest, res) => {
  const parsed = productSchema.partial().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  const body = parsed.data;
  const supabase = clientForRequest(req.header('authorization'));
  const { data, error } = await supabase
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
  res.json({ product: data });
});

productsRouter.delete('/:id', async (req: AuthedRequest, res) => {
  const supabase = clientForRequest(req.header('authorization'));
  const { error } = await supabase.from('products').delete().eq('id', req.params.id);
  if (error) return res.status(500).json({ error: error.message });
  res.status(204).end();
});

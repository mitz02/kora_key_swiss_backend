import { Router } from 'express';
import { z } from 'zod';
import { serviceClient } from '../lib/supabase.js';
import { requireAuth, type AuthedRequest } from '../middleware/auth.js';

export const notificationsRouter = Router();

const registerSchema = z.object({
  expoPushToken: z
    .string()
    .min(1)
    .max(512)
    .regex(/^(?:Expo(?:nent)?PushToken\[[^\]]+\]|fcm:[^\s]+)$/, 'Invalid push token'),
});

notificationsRouter.use(requireAuth);

notificationsRouter.post('/register', async (req: AuthedRequest, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  const { error } = await serviceClient().from('push_tokens').upsert(
    {
      vendor_id: req.userId,
      expo_push_token: parsed.data.expoPushToken,
    },
    { onConflict: 'vendor_id,expo_push_token' },
  );

  if (error) return res.status(500).json({ error: error.message });
  res.status(201).json({ ok: true });
});

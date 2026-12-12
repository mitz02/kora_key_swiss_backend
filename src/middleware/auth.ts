import type { NextFunction, Request, Response } from 'express';
import { clientForRequest, serviceClient } from '../lib/supabase.js';

export interface AuthedRequest extends Request {
  userId?: string;
}

/**
 * Verifies the Supabase access token and attaches the user id.
 * All downstream queries use the same JWT, so RLS enforces ownership.
 */
export async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  try {
    const authHeader = req.header('authorization');
    if (!authHeader?.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Missing bearer token' });
    }

    const supabase = clientForRequest(authHeader);
    const { data, error } = await supabase.auth.getUser();

    if (error || !data.user) {
      return res.status(401).json({ error: 'Invalid or expired token' });
    }

    // Admin suspension check (cheap PK lookup; no row = not yet a vendor).
    const { data: vendor } = await serviceClient()
      .from('vendors')
      .select('disabled')
      .eq('id', data.user.id)
      .maybeSingle();
    if (vendor?.disabled) {
      return res.status(403).json({ error: 'Account suspended by admin' });
    }

    req.userId = data.user.id;
    next();
  } catch (e) {
    next(e instanceof Error ? e : new Error('Authentication failed'));
  }
}

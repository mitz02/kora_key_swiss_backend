import type { NextFunction, Request, Response } from 'express';
import { clientForRequest, serviceClient } from '../lib/supabase.js';

export interface AdminRequest extends Request {
  userId?: string;
  adminId?: string;
  adminRole?: string;
  adminEmail?: string;
}

/**
 * Verifies the Supabase access token, then requires a row in `admins`.
 * Uses the service-role client for the roster check so RLS cannot recurse.
 */
export async function requireAdmin(req: AdminRequest, res: Response, next: NextFunction) {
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

    const { data: admin, error: adminError } = await serviceClient()
      .from('admins')
      .select('id, role, email')
      .eq('id', data.user.id)
      .maybeSingle();

    if (adminError) return res.status(500).json({ error: adminError.message });
    if (!admin) return res.status(403).json({ error: 'Not an admin' });

    req.userId = data.user.id;
    req.adminId = admin.id;
    req.adminRole = admin.role;
    req.adminEmail = admin.email;
    next();
  } catch (e) {
    next(e instanceof Error ? e : new Error('Admin auth failed'));
  }
}

/** Owner-only guard — mount after requireAdmin on routes that reshape access. */
export function requireOwner(req: AdminRequest, res: Response, next: NextFunction) {
  if (req.adminRole !== 'owner') {
    return res.status(403).json({ error: 'Owner role required' });
  }
  next();
}

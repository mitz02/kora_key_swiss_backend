import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { config } from '../config.js';

/**
 * Client that carries the caller's JWT, so Postgres Row Level Security
 * scopes every query to that vendor's own rows.
 */
export function clientForRequest(authHeader?: string): SupabaseClient {
  return createClient(config.supabase.url, config.supabase.anonKey, {
    global: {
      headers: authHeader ? { Authorization: authHeader } : {},
    },
    auth: { persistSession: false },
  });
}

/** Privileged client — server-side only (AI proxy, admin tasks). */
export function serviceClient(): SupabaseClient {
  return createClient(config.supabase.url, config.supabase.serviceRoleKey, {
    auth: { persistSession: false },
  });
}

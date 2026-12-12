import { supabase } from './supabase';

/**
 * Fetch wrapper: attaches the Supabase access token and unwraps JSON errors.
 * Base URL is same-origin in prod (Express serves the dashboard); in dev the
 * vite proxy forwards /api to the backend.
 */
export async function api<T>(path: string, options: RequestInit = {}): Promise<T> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;

  const res = await fetch(`${import.meta.env.VITE_API_URL ?? ''}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...options.headers,
    },
  });

  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message =
      typeof body.error === 'string' ? body.error : `Request failed (${res.status})`;
    throw new Error(message);
  }
  return body as T;
}

export const naira = new Intl.NumberFormat('en-NG', {
  style: 'currency',
  currency: 'NGN',
  maximumFractionDigits: 0,
});

export function formatDate(iso: string): string {
  return new Date(iso).toLocaleString();
}

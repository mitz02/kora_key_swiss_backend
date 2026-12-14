/* eslint-disable no-console */
import { serviceClient } from './supabase.js';

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';

export type PushData = Record<string, string>;

interface ExpoPushTicket {
  status: 'ok' | 'error';
  id?: string;
  message?: string;
  details?: unknown;
}

/**
 * Send a push notification to every registered device for a vendor.
 * Never throws — push is best-effort — but it is awaited so the request is not
 * abandoned when the serverless invocation returns. Delivery failures are
 * logged (Expo returns per-message tickets with `status: 'error'`).
 */
export async function sendVendorPush(
  vendorId: string,
  title: string,
  body: string,
  data?: PushData,
): Promise<void> {
  try {
    const { data: rows, error } = await serviceClient()
      .from('push_tokens')
      .select('expo_push_token')
      .eq('vendor_id', vendorId);

    if (error) {
      console.error('[push] token lookup failed:', error.message);
      return;
    }
    if (!rows || rows.length === 0) {
      console.warn('[push] no registered tokens for vendor', vendorId);
      return;
    }

    const messages = rows.map((row) => ({
      to: row.expo_push_token as string,
      title,
      body,
      sound: 'default',
      priority: 'high',
      channelId: 'payments',
      ...(data ? { data } : {}),
    }));

    const res = await fetch(EXPO_PUSH_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(messages),
    });

    const text = await res.text();
    if (!res.ok) {
      console.error('[push] Expo HTTP', res.status, text);
      return;
    }

    try {
      const parsed = JSON.parse(text) as { data?: ExpoPushTicket[] };
      const failures = (parsed.data ?? []).filter((t) => t.status === 'error');
      if (failures.length > 0) {
        console.error(
          '[push] Expo rejected',
          failures.length,
          'message(s):',
          JSON.stringify(failures),
        );
      }
    } catch {
      // Non-JSON response — HTTP was ok, nothing more to do.
    }
  } catch (e) {
    console.error('[push] send failed:', e instanceof Error ? e.message : e);
  }
}

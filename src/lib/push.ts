/* eslint-disable no-console */
import crypto from 'node:crypto';
import { serviceClient } from './supabase.js';

const EXPO_PUSH_URL = 'https://exp.host/--/api/v2/push/send';
const GOOGLE_OAUTH_URL = 'https://oauth2.googleapis.com/token';
const FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';

export type PushData = Record<string, string>;

interface ExpoPushTicket {
  status: 'ok' | 'error';
  id?: string;
  message?: string;
  details?: unknown;
}

interface FirebaseServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

let cachedAccessToken: { token: string; expiresAt: number } | null = null;

function loadServiceAccount(): FirebaseServiceAccount | null {
  const raw = process.env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim();
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<FirebaseServiceAccount>;
    if (parsed.project_id && parsed.client_email && parsed.private_key) {
      return parsed as FirebaseServiceAccount;
    }
  } catch {
    console.error('[push] Invalid FIREBASE_SERVICE_ACCOUNT_JSON');
  }
  return null;
}

function base64Url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

async function getFcmAccessToken(sa: FirebaseServiceAccount): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (cachedAccessToken && cachedAccessToken.expiresAt > now + 60) {
    return cachedAccessToken.token;
  }

  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64Url(
    JSON.stringify({
      iss: sa.client_email,
      scope: FCM_SCOPE,
      aud: GOOGLE_OAUTH_URL,
      iat: now,
      exp: now + 3600,
    }),
  );
  const signingInput = `${header}.${claim}`;
  const signature = crypto
    .createSign('RSA-SHA256')
    .update(signingInput)
    .sign(sa.private_key);
  const jwt = `${signingInput}.${base64Url(signature)}`;

  const res = await fetch(GOOGLE_OAUTH_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    }),
  });
  const json = (await res.json()) as { access_token?: string; expires_in?: number; error_description?: string };
  if (!res.ok || !json.access_token) {
    throw new Error(json.error_description || `Google OAuth HTTP ${res.status}`);
  }
  cachedAccessToken = {
    token: json.access_token,
    expiresAt: now + (json.expires_in ?? 3600),
  };
  return cachedAccessToken.token;
}

async function sendDirectFcm(
  tokens: string[],
  title: string,
  body: string,
  data?: PushData,
): Promise<void> {
  const sa = loadServiceAccount();
  if (!sa) {
    console.warn('[push] fcm: tokens present but FIREBASE_SERVICE_ACCOUNT_JSON is not set');
    return;
  }

  const accessToken = await getFcmAccessToken(sa);
  const endpoint = `https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`;
  const payloadData: Record<string, string> = {
    ...(data ?? {}),
    title,
    body,
  };

  await Promise.all(
    tokens.map(async (token) => {
      try {
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            message: {
              token,
              // Data-only high-priority message so Android always wakes
              // KoraKeyFirebaseMessagingService.onMessageReceived() even when
              // the app is killed, backgrounded, or the screen is locked.
              data: payloadData,
              android: {
                priority: 'HIGH',
              },
            },
          }),
        });
        if (!res.ok) {
          console.error('[push] FCM v1 HTTP', res.status, await res.text());
        }
      } catch (e) {
        console.error('[push] FCM v1 send failed:', e instanceof Error ? e.message : e);
      }
    }),
  );
}

async function sendExpoPush(
  tokens: string[],
  title: string,
  body: string,
  data?: PushData,
): Promise<void> {
  // Send data-only high-priority payload (title & body inside `data`) so Android
  // invokes KoraKeyFirebaseMessagingService.onMessageReceived() even when locked.
  const messages = tokens.map((to) => ({
    to,
    priority: 'high',
    _contentAvailable: true,
    data: {
      ...(data ?? {}),
      title,
      body,
    },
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
}

/**
 * Send a push notification to every registered device for a vendor.
 * Supports direct FCM v1 (`fcm:<token>`) and Expo Push (`ExponentPushToken[...]`).
 * Never throws — push is best-effort — but it is awaited so the request is not
 * abandoned when the serverless invocation returns.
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

    const fcmTokens: string[] = [];
    const expoTokens: string[] = [];
    for (const row of rows) {
      const tok = String(row.expo_push_token ?? '');
      if (tok.startsWith('fcm:')) {
        fcmTokens.push(tok.slice(4));
      } else if (tok) {
        expoTokens.push(tok);
      }
    }

    await Promise.all([
      fcmTokens.length > 0 ? sendDirectFcm(fcmTokens, title, body, data) : Promise.resolve(),
      expoTokens.length > 0 ? sendExpoPush(expoTokens, title, body, data) : Promise.resolve(),
    ]);
  } catch (e) {
    console.error('[push] send failed:', e instanceof Error ? e.message : e);
  }
}

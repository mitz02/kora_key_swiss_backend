import dotenv from 'dotenv';

dotenv.config();

function required(name: string, fallback?: string): string {
  const value = process.env[name] ?? fallback;
  if (!value) throw new Error(`Missing required env var: ${name}`);
  return value;
}

export const config = {
  port: Number(process.env.PORT ?? 3000),
  corsOrigin: process.env.CORS_ORIGIN ?? '*',
  supabase: {
    url: required('SUPABASE_URL'),
    anonKey: required('SUPABASE_ANON_KEY'),
    serviceRoleKey: required('SUPABASE_SERVICE_ROLE_KEY'),
  },
  llm: {
    apiUrl: process.env.LLM_API_URL ?? '',
    apiKey: process.env.LLM_API_KEY ?? '',
    model: process.env.LLM_MODEL ?? 'gpt-4o-mini',
  },
  squad: {
    secretKey: process.env.SQUAD_SECRET_KEY ?? '',
    publicKey: process.env.SQUAD_PUBLIC_KEY ?? '',
    merchantId: process.env.SQUAD_MERCHANT_ID ?? '',
    baseUrl:
      process.env.SQUAD_BASE_URL ??
      (process.env.SQUAD_ENV === 'production'
        ? 'https://api-d.squadco.com'
        : 'https://sandbox-api-d.squadco.com'),
    beneficiaryAccount: process.env.SQUAD_BENEFICIARY_ACCOUNT ?? '',
    webhookSecret: process.env.SQUAD_WEBHOOK_SECRET ?? process.env.SQUAD_SECRET_KEY ?? '',
  },
};

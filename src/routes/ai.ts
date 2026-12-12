import { Router } from 'express';
import { z } from 'zod';
import { config } from '../config.js';
import { requireAuth, type AuthedRequest } from '../middleware/auth.js';

export const aiRouter = Router();

const actionSchema = z.object({
  action: z.enum([
    'improve',
    'grammar',
    'professional',
    'shorter',
    'friendlier',
    'persuasive',
    'translate',
    'reply',
  ]),
  inputText: z.string().min(1),
  lastCustomerMessage: z.string().optional(),
  locale: z.string().default('en-NG'),
});

const SYSTEM_PROMPTS: Record<string, string> = {
  improve: 'Rewrite the vendor\'s message so it reads better while keeping its meaning and Nigerian market tone.',
  grammar: 'Fix grammar and spelling only. Keep the original tone and length.',
  professional: 'Make the message more professional and polite for a customer.',
  shorter: 'Shorten the message without losing key information.',
  friendlier: 'Make the message warmer and friendlier.',
  persuasive: 'Make the message more persuasive for sales, without being pushy.',
  translate: 'Translate the message between English, Nigerian Pidgin, Yoruba, Igbo, and Hausa as requested. Keep the same meaning.',
  reply: 'Write a short, helpful reply from a Nigerian vendor to the customer message provided.',
};

aiRouter.post('/action', requireAuth, async (req: AuthedRequest, res) => {
  const parsed = actionSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.flatten() });

  const { action, inputText, lastCustomerMessage, locale } = parsed.data;

  if (!config.llm.apiKey || !config.llm.apiUrl) {
    return res.status(501).json({
      error: 'LLM not configured',
      note: 'Set LLM_API_URL and LLM_API_KEY in .env',
    });
  }

  try {
    const response = await fetch(config.llm.apiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${config.llm.apiKey}`,
      },
      body: JSON.stringify({
        model: config.llm.model,
        temperature: 0.6,
        messages: [
          { role: 'system', content: SYSTEM_PROMPTS[action] },
          {
            role: 'user',
            content: [
              `Locale: ${locale}`,
              lastCustomerMessage ? `Last customer message: ${lastCustomerMessage}` : '',
              `Vendor text:\n${inputText}`,
            ]
              .filter(Boolean)
              .join('\n\n'),
          },
        ],
      }),
    });

    if (!response.ok) {
      const detail = await response.text();
      return res.status(502).json({ error: 'LLM request failed', detail });
    }

    const result = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const generatedText = result.choices?.[0]?.message?.content?.trim();

    if (!generatedText) {
      return res.status(502).json({ error: 'LLM returned an empty response' });
    }

    res.json({ action, originalText: inputText, generatedText });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'AI request failed' });
  }
});

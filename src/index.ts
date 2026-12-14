import express from 'express';
import cors from 'cors';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { productsRouter } from './routes/products.js';
import { debtsRouter } from './routes/debts.js';
import { quickRepliesRouter } from './routes/quickReplies.js';
import { receiptsRouter } from './routes/receipts.js';
import { aiRouter } from './routes/ai.js';
import { adminRouter } from './routes/admin.js';
import { paymentsRouter, paymentsWebhookRouter } from './routes/payments.js';
import { notificationsRouter } from './routes/notifications.js';

const app = express();

app.use(cors({ origin: config.corsOrigin }));
app.use(express.json({ limit: '1mb' }));

app.get('/health', (_req, res) => {
  res.json({ status: 'ok', service: 'korakey-backend', time: new Date().toISOString() });
});

app.use('/api/products', productsRouter);
app.use('/api/debts', debtsRouter);
app.use('/api/quick-replies', quickRepliesRouter);
app.use('/api/receipts', receiptsRouter);
app.use('/api/ai', aiRouter);
app.use('/api/admin', adminRouter);
// Squad webhook first — no JWT; signature verified inside the handler.
app.use('/api/payments/webhooks', paymentsWebhookRouter);
app.use('/api/payments', paymentsRouter);
app.use('/api/notifications', notificationsRouter);

// Serve the built admin dashboard (backend/dashboard/dist) when present.
// Works from both src/ (tsx dev) and dist/ (compiled) since they sit one level deep.
const dashboardDist = path.resolve(__dirname, '../dashboard/dist');
if (fs.existsSync(dashboardDist)) {
  app.use(express.static(dashboardDist));
  app.use((req, res, next) => {
    if (req.method !== 'GET' || req.path.startsWith('/api')) return next();
    res.sendFile(path.join(dashboardDist, 'index.html'), (err) => {
      if (err) next();
    });
  });
}

app.use((_req, res) => {
  res.status(404).json({ error: 'Not found' });
});

if (!process.env.VERCEL && !process.env.NETLIFY) {
  app.listen(config.port, () => {
    // eslint-disable-next-line no-console
    console.log(`korakey-backend listening on http://localhost:${config.port}`);
  });
}

export default app;

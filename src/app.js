import { timingSafeEqual } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { runComponent } from './component.js';
import { logger } from './logger.js';
import { validatePayload } from './validate.js';

function authorised(req, secret) {
  if (!secret) return true;
  const supplied = Buffer.from(String(req.get('authorization') || '').replace(/^Bearer\s+/i, ''));
  const expected = Buffer.from(secret);
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

/**
 * @param {object} opts
 * @param {string} [opts.webhookSecret] shared secret expected as `Authorization: Bearer <secret>`
 * @param {'sync'|'async'} [opts.mode] sync: run, then 204. async: 204 immediately, progress via callback.
 */
export function createApp({
  webhookSecret = process.env.WEBHOOK_SECRET,
  mode = process.env.RESPONSE_MODE || 'sync',
  fetchImpl = fetch,
  pollIntervalMs,
  publicUrl,
} = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));

  // Hosted demo app (static SPA) that the 'Demo app' step points sellers at.
  app.use(express.static(fileURLToPath(new URL('../public', import.meta.url)), { extensions: ['html'] }));

  app.get('/health', (_req, res) => res.json({ status: 'ok' }));

  app.post('/webhook', async (req, res) => {
    if (!authorised(req, webhookSecret)) return res.status(401).json({ error: 'unauthorised' });

    const errors = validatePayload(req.body);
    if (errors.length) return res.status(400).json({ error: 'invalid_payload', details: errors });

    const run = () => runComponent(req.body, { fetchImpl, pollIntervalMs, publicUrl });

    if (mode === 'async') {
      res.status(204).end();
      run().catch((err) => logger.error('unhandled component error', { error: err.message }));
      return;
    }

    const outcome = await run();
    if (outcome.state === 'fail') return res.status(502).json({ error: 'component_failed', message: outcome.message });
    return res.status(204).end();
  });

  app.use((err, _req, res, _next) => {
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'invalid_json' });
    logger.error('request error', { error: err.message });
    return res.status(500).json({ error: 'internal_error' });
  });

  return app;
}

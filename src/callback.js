import { logger as rootLogger } from './logger.js';

/**
 * Sends lifecycle PATCH updates to the demo platform callback URL.
 * Callback failures are logged but never fail the automation itself.
 */
export function createReporter(callbackUrl, { fetchImpl = fetch, logger = rootLogger, timeoutMs = 5000 } = {}) {
  const send = async (state, message, deploymentData) => {
    logger.info('lifecycle', { state, message });
    if (!callbackUrl) return;
    try {
      const res = await fetchImpl(callbackUrl, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          ...(process.env.CALLBACK_TOKEN && { authorization: `Bearer ${process.env.CALLBACK_TOKEN}` }),
        },
        body: JSON.stringify({ state, message, ...(deploymentData && { deploymentData }) }),
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!res.ok) logger.warn('callback rejected', { state, status: res.status });
    } catch (err) {
      logger.warn('callback failed', { state, error: err.message });
    }
  };

  return {
    update: (message, data) => send('update', message, data),
    finish: (message, data) => send('finish', message, data),
    fail: (message, data) => send('fail', message, data),
  };
}

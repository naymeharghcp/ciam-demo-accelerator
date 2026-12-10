import { createApp } from './app.js';
import { logger } from './logger.js';

const port = Number(process.env.PORT) || 3000;

createApp().listen(port, () => {
  logger.info('listening', { port, mode: process.env.RESPONSE_MODE || 'sync', auth: Boolean(process.env.WEBHOOK_SECRET) });
});

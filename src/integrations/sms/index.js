import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { AppError } from '../../utils/AppError.js';
import { testOutbox } from '../outbox.js';

// No SMS provider is configured yet. Pakistan-specific providers will be added behind this function.
export async function sendSms({ to, text }) {
  if (env.isTest) {
    testOutbox.push({ channel: 'sms', to, text });
    return;
  }
  if (!env.isProd) {
    logger.info({ to, text }, 'DEV sms (not sent)');
    return;
  }
  throw new AppError('SMS delivery is not configured', 503, { code: 'SMS_NOT_CONFIGURED' });
}

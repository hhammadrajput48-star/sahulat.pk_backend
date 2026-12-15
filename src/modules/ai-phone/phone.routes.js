import express, { Router } from 'express';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { AppError } from '../../utils/AppError.js';
import * as service from './phone.service.js';
import { isValidTwilioRequest } from './twilio.js';

// Called by Twilio, not by browsers: no cookies, no login. The Twilio signature is the credential.
// Switched off (503) until TWILIO_AUTH_TOKEN and API_PUBLIC_URL are configured.
export function createAiPhoneRouter() {
  const router = Router();
  router.use(express.urlencoded({ extended: false, limit: '20kb', parameterLimit: 50 }));

  router.use((req, _res, next) => {
    if (!env.TWILIO_AUTH_TOKEN || !env.API_PUBLIC_URL) {
      return next(
        AppError.serviceUnavailable('The phone assistant is not configured', {
          code: 'PHONE_NOT_CONFIGURED',
        }),
      );
    }
    // Twilio signs the exact public URL it called, including the query string.
    const fullUrl = `${env.API_PUBLIC_URL}${req.originalUrl}`;
    if (
      !isValidTwilioRequest(env.TWILIO_AUTH_TOKEN, fullUrl, req.body, req.get('x-twilio-signature'))
    ) {
      logger.warn({ securityEvent: true, path: req.path }, 'Invalid Twilio signature');
      return next(AppError.forbidden('Invalid signature', { code: 'TWILIO_SIGNATURE_INVALID' }));
    }
    return next();
  });

  const xml = (handler) => async (req, res) => {
    const body = await handler(req.body ?? {}, req.query ?? {});
    res.type('text/xml').send(body);
  };
  router.post(
    '/incoming',
    xml((b) => service.incoming({ from: b.From })),
  );
  router.post(
    '/consent',
    xml((b) => service.consent({ from: b.From, callSid: b.CallSid, digits: b.Digits })),
  );
  router.post(
    '/turn',
    xml((b, q) =>
      service.turn({
        callSid: b.CallSid,
        speech: b.SpeechResult,
        retriesLeft: Math.min(2, Math.max(0, Number.parseInt(q.r, 10) || 0)),
      }),
    ),
  );
  router.post(
    '/status',
    xml(async (b) => {
      await service.statusCallback({
        callSid: b.CallSid,
        callStatus: b.CallStatus,
        duration: b.CallDuration,
      });
      return '<?xml version="1.0" encoding="UTF-8"?><Response/>';
    }),
  );
  return router;
}

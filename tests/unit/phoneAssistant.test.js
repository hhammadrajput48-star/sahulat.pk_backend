import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { errorHandler, notFoundHandler } from '../../src/middleware/errorHandler.js';
import { createAiPhoneRouter } from '../../src/modules/ai-phone/phone.routes.js';
import {
  gatherSpeech,
  isValidTwilioRequest,
  say,
  twilioSignature,
  twiml,
} from '../../src/modules/ai-phone/twilio.js';

const calls = vi.hoisted(() => []);
vi.mock('../../src/modules/ai-phone/phone.service.js', () => ({
  incoming: vi.fn(async (a) => {
    calls.push(['incoming', a]);
    return '<Response/>';
  }),
  consent: vi.fn(async (a) => {
    calls.push(['consent', a]);
    return '<Response/>';
  }),
  turn: vi.fn(async (a) => {
    calls.push(['turn', a]);
    return '<Response/>';
  }),
  statusCallback: vi.fn(async (a) => {
    calls.push(['status', a]);
  }),
}));

const TOKEN = process.env.TWILIO_AUTH_TOKEN;
const BASE = process.env.API_PUBLIC_URL;
const app = express();
app.use('/api/v1/voice/twilio', createAiPhoneRouter());
app.use(notFoundHandler);
app.use(errorHandler);

const send = (path, params, { signature, token = TOKEN } = {}) => {
  const sig = signature ?? twilioSignature(token, `${BASE}/api/v1/voice/twilio${path}`, params);
  return request(app)
    .post(`/api/v1/voice/twilio${path}`)
    .set('X-Twilio-Signature', sig)
    .type('form')
    .send(params);
};

describe('Twilio signature', () => {
  it('matches the example in Twilio documentation style: only the right token and data verify', () => {
    const params = { Digits: '1', From: '+923001234567', CallSid: 'CA123' };
    const url = 'https://example.com/voice?x=1';
    const sig = twilioSignature('tok-0123456789abcdef0123', url, params);
    expect(isValidTwilioRequest('tok-0123456789abcdef0123', url, params, sig)).toBe(true);
    expect(isValidTwilioRequest('other-token-0123456789abcd', url, params, sig)).toBe(false);
    expect(
      isValidTwilioRequest('tok-0123456789abcdef0123', url, { ...params, Digits: '2' }, sig),
    ).toBe(false);
    expect(isValidTwilioRequest('tok-0123456789abcdef0123', `${url}&y=2`, params, sig)).toBe(false);
    expect(isValidTwilioRequest('tok-0123456789abcdef0123', url, params, undefined)).toBe(false);
  });
});

describe('phone routes', () => {
  it('refuse requests without a valid Twilio signature and run nothing', async () => {
    calls.length = 0;
    const params = { From: '+923001234567', CallSid: 'CA1' };
    expect(
      (await request(app).post('/api/v1/voice/twilio/incoming').type('form').send(params)).status,
    ).toBe(403);
    expect((await send('/incoming', params, { signature: 'bm90LXZhbGlk' })).status).toBe(403);
    expect((await send('/incoming', params, { token: 'x'.repeat(32) })).status).toBe(403);
    expect(calls).toHaveLength(0);
  });

  it('pass verified requests to the service with the caller data', async () => {
    calls.length = 0;
    const res = await send('/turn?r=1', { CallSid: 'CA9', SpeechResult: 'nal leak hai' });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/xml/);
    expect(calls[0]).toEqual(['turn', { callSid: 'CA9', speech: 'nal leak hai', retriesLeft: 1 }]);
  });

  it('signature covers the query string, so a changed query is refused', async () => {
    const params = { CallSid: 'CA9', SpeechResult: 'x' };
    const sig = twilioSignature(TOKEN, `${BASE}/api/v1/voice/twilio/turn?r=1`, params);
    const res = await send('/turn?r=2', params, { signature: sig });
    expect(res.status).toBe(403);
  });
});

describe('TwiML safety', () => {
  it('escapes everything that is spoken, so the AI cannot inject markup', () => {
    const out = twiml(say('</Say><Dial>+1900</Dial><Say>', 'en-US'));
    expect(out).not.toContain('<Dial>');
    expect(out).toContain('&lt;/Say&gt;');
  });

  it('caps the length of what is spoken', () => {
    expect(say('a'.repeat(5000), 'en-US').length).toBeLessThan(700);
  });

  it('escapes the action url and language', () => {
    const out = gatherSpeech({ action: 'https://x/y?a=1&b="2"', language: 'en"US', prompt: '' });
    expect(out).toContain('a=1&amp;b=&quot;2&quot;');
    expect(out).toContain('language="en&quot;US"');
  });
});

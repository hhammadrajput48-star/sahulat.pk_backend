import request from 'supertest';
import { testOutbox } from '../src/integrations/outbox.js';
import { createApp } from '../src/app.js';
import { createMemoryKv } from '../src/utils/kv.js';

export const PASSWORD = 'Sup3rSecret1';
let counter = 0;

export const makeApp = (options = {}) =>
  createApp({
    kv: createMemoryKv(),
    authRateLimit: { limit: 10_000 },
    apiRateLimit: { limit: 100_000 },
    ...options,
  });

export const customerBody = (over = {}) => {
  counter += 1;
  return {
    fullName: 'Ali Khan',
    email: `ali${counter}@example.com`,
    password: PASSWORD,
    role: 'customer',
    ...over,
  };
};
export const workerBody = (over = {}) =>
  customerBody({ fullName: 'Bilal Ahmed', role: 'worker', ...over });

// Registers a user and returns a supertest agent that holds that user's session cookies.
export async function registerAgent(app, body = customerBody()) {
  const agent = request.agent(app);
  const res = await agent.post('/api/v1/auth/register').send(body);
  if (res.status !== 201)
    throw new Error(`register failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { agent, body, user: res.body.data.user, res };
}

export const cookieValue = (res, name) => {
  const header = (res.headers['set-cookie'] ?? []).find((c) => c.startsWith(`${name}=`));
  return header ? header.split(';')[0].slice(name.length + 1) : null;
};

export const lastCode = (to) => {
  const msg = [...testOutbox].reverse().find((m) => m.to === to);
  return msg?.text.match(/\b(\d{6})\b/)?.[1] ?? null;
};

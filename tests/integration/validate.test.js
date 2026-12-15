import { describe, it, expect } from 'vitest';
import request from 'supertest';
import { z } from 'zod';
import { makeTestApp } from '../helpers.js';
import { validate } from '../../src/middleware/validate.js';
import {
  idParamsSchema,
  paginationQuerySchema,
  passwordSchema,
} from '../../src/validators/common.js';

const app = makeTestApp((a) => {
  a.post('/items', validate({ body: z.strictObject({ title: z.string().min(1) }) }), (req, res) =>
    res.status(201).json({ data: req.valid.body }),
  );
  a.get('/items/:id', validate({ params: idParamsSchema }), (req, res) =>
    res.json({ id: req.valid.params.id }),
  );
  a.get('/items', validate({ query: paginationQuerySchema }), (req, res) =>
    res.json(req.valid.query),
  );
});

describe('validate middleware: chained calls', () => {
  it('keeps results from earlier validate() calls on the same route', async () => {
    const chained = makeTestApp((a) => {
      a.post(
        '/items/:id',
        validate({ params: idParamsSchema }),
        validate({ body: z.strictObject({ title: z.string().min(1) }) }),
        (req, res) => res.json({ id: req.valid.params.id, title: req.valid.body.title }),
      );
    });
    const res = await request(chained).post('/items/507f1f77bcf86cd799439011').send({ title: 'x' });
    expect(res.body).toEqual({ id: '507f1f77bcf86cd799439011', title: 'x' });
  });
});

describe('validate middleware', () => {
  it('rejects unknown fields (mass assignment, e.g. role: admin)', async () => {
    const res = await request(app).post('/items').send({ title: 'x', role: 'admin' });
    expect(res.status).toBe(422);
    expect(res.body.errors[0].field).toMatch(/^body/);
  });

  it('rejects NoSQL operator objects in place of strings', async () => {
    const res = await request(app)
      .post('/items')
      .send({ title: { $ne: null } });
    expect(res.status).toBe(422);
  });

  it('accepts a valid body', async () => {
    expect((await request(app).post('/items').send({ title: 'ok' })).status).toBe(201);
  });

  it('rejects invalid ObjectIds and accepts valid ones', async () => {
    expect((await request(app).get('/items/not-an-id')).status).toBe(422);
    expect((await request(app).get('/items/507f1f77bcf86cd799439011')).status).toBe(200);
  });

  it('applies pagination defaults and caps the limit', async () => {
    const ok = await request(app).get('/items');
    expect(ok.body).toEqual({ page: 1, limit: 20 });
    expect((await request(app).get('/items?limit=1000')).status).toBe(422);
  });

  it('does not parse nested query operators into objects', async () => {
    expect((await request(app).get('/items?page[$gt]=1')).status).toBe(422);
  });

  it('enforces password policy', () => {
    expect(passwordSchema.safeParse('short1').success).toBe(false);
    expect(passwordSchema.safeParse('onlyletters').success).toBe(false);
    expect(passwordSchema.safeParse('a'.repeat(200) + '1').success).toBe(false);
    expect(passwordSchema.safeParse('Valid-pass1').success).toBe(true);
  });
});

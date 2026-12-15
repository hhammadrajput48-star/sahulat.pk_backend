import request from 'supertest';
import { Category, User } from '../src/models/index.js';
import { hashPassword } from '../src/utils/password.js';
import { PASSWORD, customerBody, lastCode, registerAgent, workerBody } from './authHelpers.js';

export const API = '/api/v1';
export const oid = '507f1f77bcf86cd799439011';

export async function verifiedAgent(app, body) {
  const registered = await registerAgent(app, body);
  const code = lastCode(registered.body.email);
  const res = await registered.agent.post(`${API}/auth/verify-email/confirm`).send({ code });
  if (res.status !== 200) throw new Error(`verify failed: ${res.status}`);
  return registered;
}

// registered but contact NOT verified
export const registerAgentUnverified = (app, body) => registerAgent(app, body);

let categoryCounter = 0;
export const makeCategory = (name = `Electrician ${(categoryCounter += 1)}`, extra = {}) =>
  Category.create({
    name,
    slug: name.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
    supportsEmergency: true,
    ...extra,
  });

export async function customerWithAddress(app, { area = 'DHA', body } = {}) {
  const customer = await verifiedAgent(app, body ?? customerBody());
  const res = await customer.agent.post(`${API}/addresses`).send({
    line1: 'House 12, Street 4',
    area,
    location: { longitude: 67.05, latitude: 24.82 },
  });
  return { ...customer, addressId: res.body.data.address.id };
}

export async function readyWorker(app, categories, { areas = [], fullName = 'Bilal Ahmed' } = {}) {
  const worker = await verifiedAgent(app, workerBody({ fullName }));
  const res = await worker.agent.patch(`${API}/workers/me`).send({
    categories: categories.map((c) => String(c._id ?? c)),
    serviceAreas: areas,
  });
  if (res.status !== 200)
    throw new Error(`worker setup failed: ${res.status} ${JSON.stringify(res.body)}`);
  return worker;
}

export async function adminAgent(app, permissions) {
  const email = `admin${Math.random().toString(36).slice(2, 8)}@example.com`;
  await User.create({
    fullName: 'Site Admin',
    email,
    passwordHash: await hashPassword(PASSWORD),
    role: 'admin',
    adminPermissions: permissions,
    emailVerified: true,
  });
  const agent = request.agent(app);
  await agent.post(`${API}/auth/login`).send({ identifier: email, password: PASSWORD });
  return agent;
}

export const bookingPayload = (categoryId, addressId, over = {}) => ({
  categoryId: String(categoryId),
  addressId,
  title: 'Fix kitchen wiring',
  description: 'Short circuit in the kitchen, sparks from the socket',
  ...over,
});

export async function createBooking(customer, category, over = {}) {
  const res = await customer.agent
    .post(`${API}/bookings`)
    .send(bookingPayload(category._id, customer.addressId, over));
  if (res.status !== 201)
    throw new Error(`booking failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data.booking;
}

export async function sendQuote(worker, bookingId, amountPaisa = 500000, over = {}) {
  const res = await worker.agent
    .post(`${API}/bookings/${bookingId}/quotes`)
    .send({ amountPaisa, ...over });
  if (res.status !== 201)
    throw new Error(`quote failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.data.quote;
}

// customer + worker + category + an open booking with one quote
export async function bookingWithQuote(app, { amountPaisa = 500000 } = {}) {
  const category = await makeCategory();
  const customer = await customerWithAddress(app);
  const worker = await readyWorker(app, [category]);
  const booking = await createBooking(customer, category);
  const quote = await sendQuote(worker, booking.id, amountPaisa);
  return { category, customer, worker, booking, quote };
}

// ... and the quote accepted, so the booking is "assigned"
export async function assignedBooking(app, opts) {
  const ctx = await bookingWithQuote(app, opts);
  const res = await ctx.customer.agent.post(`${API}/quotes/${ctx.quote.id}/accept`);
  if (res.status !== 200)
    throw new Error(`accept failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { ...ctx, booking: res.body.data.booking };
}

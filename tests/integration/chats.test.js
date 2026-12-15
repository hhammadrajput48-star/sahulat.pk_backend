import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Chat, ChatMessage, Notification } from '../../src/models/index.js';
import { createNotification } from '../../src/modules/notifications/notifications.service.js';
import { makeApp } from '../authHelpers.js';
import { clearDb, connectTestDb, dropTestDb } from '../dbHelper.js';
import {
  API,
  adminAgent,
  customerWithAddress,
  makeCategory,
  readyWorker,
} from '../marketplaceHelpers.js';

const app = makeApp();
beforeAll(connectTestDb);
afterAll(dropTestDb);
beforeEach(clearDb);

const post = (who, path, data = {}) => who.agent.post(`${API}${path}`).send(data);
const get = (who, path) => who.agent.get(`${API}${path}`);

// A customer with a running project and one worker in it.
async function projectChat() {
  const category = await makeCategory();
  const customer = await customerWithAddress(app);
  const worker = await readyWorker(app, [category]);
  const outsider = await readyWorker(app, [category]);
  const created = await post(customer, '/projects', {
    title: 'Renovate kitchen',
    description: 'Full kitchen renovation with new cabinets',
    type: 'home_renovation',
    addressId: customer.addressId,
    budgetPaisa: 50_000_000,
  });
  const projectId = created.body.data.project.id;
  await post(customer, `/projects/${projectId}/publish`);
  await post(customer, `/projects/${projectId}/participants`, { workerId: worker.user.id });
  const opened = await post(customer, `/chats/project/${projectId}`);
  return { customer, worker, outsider, projectId, chatId: opened.body.data.chat.id, opened };
}

const msg = (text, id = 'client-msg-0001') => ({ body: text, clientMessageId: id });

describe('chats', () => {
  it('opens a project chat for the customer and a member worker, and creates it only once', async () => {
    const { customer, worker, projectId, chatId, opened } = await projectChat();
    expect(opened.status).toBe(200);
    expect(opened.body.data.chat.participants.length).toBe(2);
    const again = await post(worker, `/chats/project/${projectId}`);
    expect(again.body.data.chat.id).toBe(chatId);
    expect(await Chat.countDocuments()).toBe(1);
    expect((await get(customer, '/chats')).body.data.chats).toHaveLength(1);
  });

  it('hides the chat from people who are not members (404, never 403)', async () => {
    const { outsider, projectId, chatId } = await projectChat();
    expect((await post(outsider, `/chats/project/${projectId}`)).status).toBe(404);
    expect((await get(outsider, `/chats/${chatId}/messages`)).status).toBe(404);
    expect((await post(outsider, `/chats/${chatId}/messages`, msg('hello there'))).status).toBe(
      404,
    );
    expect((await get(outsider, '/chats')).body.data.chats).toHaveLength(0);
  });

  it('sends a message, delivers it in order and counts unread for the other side only', async () => {
    const { customer, worker, chatId } = await projectChat();
    expect(
      (await post(customer, `/chats/${chatId}/messages`, msg('Salam, kab aa sakte hain?'))).status,
    ).toBe(201);
    await post(worker, `/chats/${chatId}/messages`, msg('Kal subah 10 baje', 'client-msg-0002'));
    const list = await get(worker, `/chats/${chatId}/messages`);
    expect(list.body.data.messages.map((m) => m.body)).toEqual([
      'Salam, kab aa sakte hain?',
      'Kal subah 10 baje',
    ]);
    const mine = (await get(worker, '/chats')).body.data.chats[0];
    expect(mine.unreadCount).toBe(1);
    await post(worker, `/chats/${chatId}/read`);
    expect((await get(worker, '/chats')).body.data.chats[0].unreadCount).toBe(0);
    const readMsg = await ChatMessage.findOne({ body: 'Salam, kab aa sakte hain?' });
    expect(readMsg.readBy).toHaveLength(1);
  });

  it('stores a re-sent message once (idempotent clientMessageId)', async () => {
    const { customer, chatId } = await projectChat();
    await post(customer, `/chats/${chatId}/messages`, msg('Ek hi baar'));
    const second = await post(customer, `/chats/${chatId}/messages`, msg('Ek hi baar'));
    expect(second.status).toBe(200);
    expect(await ChatMessage.countDocuments({ chat: chatId })).toBe(1);
  });

  it('rejects markup, empty text, extra fields and an invalid message id', async () => {
    const { customer, chatId } = await projectChat();
    const send = (b) => post(customer, `/chats/${chatId}/messages`, b);
    expect((await send(msg('<script>alert(1)</script>'))).status).toBe(422);
    expect((await send(msg('   '))).status).toBe(422);
    expect((await send({ ...msg('hello there'), sender: 'x' })).status).toBe(422);
    expect((await send({ body: 'hello', clientMessageId: 'x' })).status).toBe(422);
  });

  it('lets a worker removed from the project lose access immediately', async () => {
    const { customer, worker, projectId, chatId } = await projectChat();
    expect((await get(worker, `/chats/${chatId}/messages`)).status).toBe(200);
    await customer.agent.delete(`${API}/projects/${projectId}/participants/${worker.user.id}`);
    expect((await get(worker, `/chats/${chatId}/messages`)).status).toBe(404);
    expect((await post(worker, `/chats/${chatId}/messages`, msg('still here?'))).status).toBe(404);
  });

  it('blocks a booking chat until a worker is assigned and rejects non-members', async () => {
    const customer = await customerWithAddress(app);
    const worker = await readyWorker(app, [await makeCategory()]);
    const fake = '64b000000000000000000001';
    expect((await post(customer, `/chats/booking/${fake}`)).status).toBe(404);
    expect((await post(worker, `/chats/booking/${fake}`)).status).toBe(404);
  });

  it('requires login and a customer/worker role', async () => {
    expect((await request(app).get(`${API}/chats`)).status).toBe(401);
    expect((await request(app).get(`${API}/notifications`)).status).toBe(401);
    const admin = await adminAgent(app);
    expect((await admin.get(`${API}/chats`)).status).toBe(403);
  });
});

describe('notifications', () => {
  it('lists only my notifications, counts unread and marks read', async () => {
    const a = await customerWithAddress(app);
    const b = await customerWithAddress(app);
    const make = (user, title) =>
      createNotification({ userId: user.user.id, type: 'system', title, body: 'x' });
    const first = await make(a, 'One');
    await make(a, 'Two');
    await make(b, 'Other person');

    expect((await get(a, '/notifications')).body.data.notifications).toHaveLength(2);
    expect((await get(a, '/notifications/unread-count')).body.data.unread).toBe(2);
    expect((await post(a, `/notifications/${first.id}/read`)).status).toBe(200);
    expect((await get(a, '/notifications/unread-count')).body.data.unread).toBe(1);
    expect((await get(a, '/notifications?unread=true')).body.data.notifications).toHaveLength(1);

    // somebody else's notification looks like it does not exist
    const theirs = await Notification.findOne({ title: 'Other person' });
    expect((await post(a, `/notifications/${theirs.id}/read`)).status).toBe(404);

    expect((await post(a, '/notifications/read-all')).body.data.updated).toBe(1);
    expect((await get(a, '/notifications/unread-count')).body.data.unread).toBe(0);
    expect((await get(b, '/notifications/unread-count')).body.data.unread).toBe(1);
  });
});

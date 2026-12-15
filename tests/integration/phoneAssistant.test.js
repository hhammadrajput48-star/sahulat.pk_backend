import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AICallLog, AIConversation, Booking, User } from '../../src/models/index.js';
import { twilioSignature } from '../../src/modules/ai-phone/twilio.js';
import { makeApp } from '../authHelpers.js';
import { clearDb, connectTestDb, dropTestDb } from '../dbHelper.js';
import { API, customerWithAddress, makeCategory } from '../marketplaceHelpers.js';

const app = makeApp();
beforeAll(connectTestDb);
afterAll(dropTestDb);
beforeEach(clearDb);

const TOKEN = process.env.TWILIO_AUTH_TOKEN;
const BASE = process.env.API_PUBLIC_URL;
const PHONE = '+923001234567';
let sid = 0;
const newSid = () => `CA${String((sid += 1)).padStart(32, '0')}`;

const call = (path, params) =>
  request(app)
    .post(`${API}/voice/twilio${path}`)
    .set('X-Twilio-Signature', twilioSignature(TOKEN, `${BASE}${API}/voice/twilio${path}`, params))
    .type('form')
    .send(params);

const customerWithPhone = async () => {
  await makeCategory('Plumber');
  const customer = await customerWithAddress(app);
  await User.updateOne({ _id: customer.user.id }, { $set: { phone: PHONE } });
  return customer;
};

describe('phone assistant (Twilio)', () => {
  it('turns away numbers that are not a customer account', async () => {
    const res = await call('/incoming', { From: PHONE, CallSid: newSid() });
    expect(res.status).toBe(200);
    expect(res.text).toContain('not linked');
    expect(res.text).toContain('<Hangup/>');
  });

  it('asks for consent first and records nothing until the caller presses 1', async () => {
    await customerWithPhone();
    const callSid = newSid();
    const hello = await call('/incoming', { From: PHONE, CallSid: callSid });
    expect(hello.text).toContain('<Gather input="dtmf"');
    expect(await AIConversation.countDocuments()).toBe(0);

    const declined = await call('/consent', { From: PHONE, CallSid: callSid, Digits: '2' });
    expect(declined.text).toContain('<Hangup/>');
    expect(await AIConversation.countDocuments()).toBe(0);
    expect(await AICallLog.countDocuments()).toBe(0);
  });

  it('prepares a draft by phone but never books; the customer confirms in the app', async () => {
    const customer = await customerWithPhone();
    const callSid = newSid();
    const consent = await call('/consent', { From: PHONE, CallSid: callSid, Digits: '1' });
    expect(consent.text).toContain('<Gather input="speech"');
    expect(await AIConversation.countDocuments()).toBe(1);
    const log = await AICallLog.findOne({ providerCallId: callSid });
    expect(log.phoneLast4).toBe('4567');
    expect(log.consentGivenAt).toBeInstanceOf(Date);

    // a repeated consent callback does not create a second conversation
    await call('/consent', { From: PHONE, CallSid: callSid, Digits: '1' });
    expect(await AIConversation.countDocuments()).toBe(1);

    const first = await call('/turn?r=2', {
      CallSid: callSid,
      SpeechResult: 'Mera nal leak kar raha hai kitchen mein',
    });
    expect(first.text).toContain('<Gather input="speech"');
    const second = await call('/turn?r=2', { CallSid: callSid, SpeechResult: 'Kal shaam 6 baje' });
    expect(second.text).toContain('Nothing is booked until you confirm');
    expect(second.text).toContain('<Hangup/>');
    expect(await Booking.countDocuments()).toBe(0);

    const convo = await AIConversation.findOne();
    expect(convo.status).toBe('awaiting_confirmation');
    expect(convo.bookingDraft.address).toBeUndefined(); // an address is never picked by phone

    // in the app: a logged-in customer picks an address and confirms
    const confirm = await customer.agent
      .post(`${API}/ai/voice/conversations/${convo.id}/confirm`)
      .send({ addressId: customer.addressId });
    expect(confirm.status).toBe(201);
    expect(await Booking.countDocuments()).toBe(1);
  });

  it('confirming a phone draft without an address, or with someone elses, is refused', async () => {
    const customer = await customerWithPhone();
    const other = await customerWithAddress(app);
    const callSid = newSid();
    await call('/consent', { From: PHONE, CallSid: callSid, Digits: '1' });
    await call('/turn?r=2', {
      CallSid: callSid,
      SpeechResult: 'Mera nal leak kar raha hai kitchen mein',
    });
    await call('/turn?r=2', { CallSid: callSid, SpeechResult: 'Kal shaam 6 baje' });
    const convo = await AIConversation.findOne();
    const url = `${API}/ai/voice/conversations/${convo.id}/confirm`;
    expect((await customer.agent.post(url).send({})).status).toBe(409);
    expect((await customer.agent.post(url).send({ addressId: other.addressId })).status).toBe(422);
    expect(await Booking.countDocuments()).toBe(0);
  });

  it('records how the call ended, and stays silent when nobody speaks', async () => {
    await customerWithPhone();
    const callSid = newSid();
    await call('/consent', { From: PHONE, CallSid: callSid, Digits: '1' });
    const quiet = await call('/turn?r=0', { CallSid: callSid });
    expect(quiet.text).toContain('<Hangup/>');
    expect(
      await AIConversation.findOne()
        .select('+messages')
        .then((c) => c.messages.length),
    ).toBe(0);

    await call('/status', { CallSid: callSid, CallStatus: 'completed', CallDuration: '42' });
    const log = await AICallLog.findOne({ providerCallId: callSid });
    expect(log.status).toBe('completed');
    expect(log.durationSeconds).toBe(42);
  });

  it('ignores turns for calls that never gave consent', async () => {
    await customerWithPhone();
    const res = await call('/turn?r=2', { CallSid: newSid(), SpeechResult: 'book me a plumber' });
    expect(res.text).toContain('went wrong');
    expect(await AIConversation.countDocuments()).toBe(0);
  });
});

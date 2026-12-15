import { ROLES, USER_STATUS } from '../../config/constants.js';
import { CALL_STATUS, CONVERSATION_STATUS as CS } from '../../config/enums.js';
import { env } from '../../config/env.js';
import { logger } from '../../config/logger.js';
import { AICallLog, AIConversation, User } from '../../models/index.js';
import { assertDailyQuota } from '../ai/ai.quota.js';
import { CONSENT_POLICY_VERSION } from '../ai-voice/voice.validators.js';
import * as voice from '../ai-voice/voice.service.js';
import { gatherDigit, gatherSpeech, hangup, say, twiml } from './twilio.js';

// Phone assistant for customers who call the platform's Twilio number.
//
// Safety rules (see docs/SECURITY.md):
//  - Every request must carry a valid Twilio signature (checked in the controller).
//  - The caller is recognised by caller ID, which can be faked. So the assistant never reads out street
//    addresses and NEVER creates a booking: it only prepares a draft. The customer reviews the draft in the
//    app, picks an address, and confirms there while logged in.
//  - The customer must give explicit consent (press 1) before anything is recorded or sent to the AI.
const MAX_TURNS_PER_CALL = 12;
const MAX_SILENT_RETRIES = 2;

const lang = () => env.TWILIO_VOICE_LANGUAGE;
const url = (path) => `${env.API_PUBLIC_URL}/api/v1/voice/twilio/${path}`;

const say_ = (text) => say(text, lang());
const bye = (text) => twiml(say_(text), hangup());

async function customerByPhone(phone) {
  if (typeof phone !== 'string' || !/^\+92\d{10}$/.test(phone)) return null;
  return User.findOne({ phone, role: ROLES.CUSTOMER, status: USER_STATUS.ACTIVE }).select('_id');
}

// 1. A call arrives: say who we are and ask for consent.
export async function incoming({ from }) {
  const customer = await customerByPhone(from);
  if (!customer) {
    return bye(
      'Sorry, this phone number is not linked to a Sahulat customer account. Please add your number in the Sahulat app and call again. Goodbye.',
    );
  }
  return twiml(
    gatherDigit({
      action: url('consent'),
      prompt: say_(
        'Welcome to Sahulat. This call is answered by an artificial intelligence assistant. What you say is processed to prepare a service request, and a text record is kept for ninety days. Press 1 to agree and continue, or hang up.',
      ),
    }),
    say_('We did not receive your answer. Goodbye.'),
    hangup(),
  );
}

// 2. Consent given: create the conversation and the call log, then start listening.
export async function consent({ from, callSid, digits }) {
  if (digits !== '1') return bye('Okay, no problem. Goodbye.');
  const customer = await customerByPhone(from);
  if (!customer) return bye('Sorry, we could not find your account. Goodbye.');

  // A repeated callback for the same call must not create a second conversation.
  const existing = await AICallLog.findOne({ providerCallId: callSid });
  if (existing) return listen('Please tell me what service you need.');

  try {
    await assertDailyQuota(customer._id);
  } catch {
    return bye("You have reached today's limit for the assistant. Please use the app. Goodbye.");
  }
  const now = new Date();
  const conversation = await AIConversation.create({
    customer: customer._id,
    channel: 'voice',
    consent: { givenAt: now, policyVersion: CONSENT_POLICY_VERSION },
  });
  await AICallLog.create({
    conversation: conversation._id,
    customer: customer._id,
    consentGivenAt: now,
    providerCallId: callSid,
    phoneLast4: from.slice(-4),
    status: CALL_STATUS.IN_PROGRESS,
    startedAt: now,
    idempotencyKey: `call-${callSid}`.slice(0, 100),
  });
  return listen(
    'Thank you. Please tell me what service you need, for example an electrician, and what the problem is.',
  );
}

const listen = (prompt, retriesLeft = MAX_SILENT_RETRIES) =>
  twiml(
    gatherSpeech({ action: url(`turn?r=${retriesLeft}`), language: lang(), prompt: say_(prompt) }),
    ...(retriesLeft > 0
      ? [`<Redirect method="POST">${url(`turn?r=${retriesLeft - 1}`)}</Redirect>`]
      : [say_('I could not hear you. Please call again. Goodbye.'), hangup()]),
  );

// 3. Each thing the caller says.
export async function turn({ callSid, speech, retriesLeft }) {
  const log = await AICallLog.findOne({ providerCallId: callSid });
  if (!log) return bye('Sorry, something went wrong. Please call again. Goodbye.');

  const text = String(speech ?? '')
    .replace(/[<>]/g, '')
    .trim()
    .slice(0, 500);
  if (!text) {
    return listen(
      'Sorry, I did not catch that. Please say it again.',
      Math.max(0, retriesLeft - 1),
    );
  }

  const convo = await AIConversation.findOne({
    _id: log.conversation,
    customer: log.customer,
  }).select('+messages');
  if (!convo || ![CS.ACTIVE, CS.AWAITING_CONFIRMATION].includes(convo.status)) {
    return bye('This request has already ended. Goodbye.');
  }
  if (convo.messages.filter((m) => m.role === 'user').length >= MAX_TURNS_PER_CALL) {
    return bye(
      'We have talked for a while. Please open the Sahulat app to finish your request. Goodbye.',
    );
  }

  let result;
  try {
    result = await voice.sendTurn(log.customer, convo._id, text, { channel: 'phone' });
  } catch (err) {
    logger.error({ err, callSid }, 'Phone assistant turn failed');
    return bye('Sorry, the assistant is not available right now. Please use the app. Goodbye.');
  }

  if (result.conversation.status === CS.AWAITING_CONFIRMATION) {
    return bye(
      `${result.reply} Your request is ready. Please open the Sahulat app, choose your address and confirm it there. Nothing is booked until you confirm. Goodbye.`,
    );
  }
  return listen(result.reply);
}

// 4. Twilio tells us how the call ended (duration, failures). Only fills in the call log.
export async function statusCallback({ callSid, callStatus, duration }) {
  const map = {
    completed: CALL_STATUS.COMPLETED,
    busy: CALL_STATUS.FAILED,
    failed: CALL_STATUS.FAILED,
    'no-answer': CALL_STATUS.NO_ANSWER,
    canceled: CALL_STATUS.CANCELLED,
  };
  const status = map[callStatus];
  if (!status) return;
  const seconds = Number.parseInt(duration, 10);
  await AICallLog.updateOne(
    { providerCallId: callSid },
    {
      $set: {
        status,
        endedAt: new Date(),
        ...(Number.isInteger(seconds) && seconds >= 0 ? { durationSeconds: seconds } : {}),
      },
    },
  );
}

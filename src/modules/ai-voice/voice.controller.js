import { sendSuccess } from '../../utils/response.js';
import { presentBooking } from '../bookings/bookings.presenter.js';
import { presentConversation } from './voice.presenter.js';
import * as service from './voice.service.js';

export async function start(req, res) {
  const convo = await service.startConversation(req.user.id, req.valid.body);
  return sendSuccess(res, {
    statusCode: 201,
    message: 'Assistant ready',
    data: { conversation: presentConversation(convo) },
  });
}

export async function list(req, res) {
  const { items, meta } = await service.listConversations(req.user.id, req.valid.query);
  return sendSuccess(res, {
    data: { conversations: items.map((c) => presentConversation(c)) },
    meta,
  });
}

export async function get(req, res) {
  const transcript = Boolean(req.valid.query.transcript);
  const convo = await service.getConversation(req.user.id, req.valid.params.id, { transcript });
  return sendSuccess(res, { data: { conversation: presentConversation(convo, { transcript }) } });
}

export async function message(req, res) {
  const { reply, conversation } = await service.sendTurn(
    req.user.id,
    req.valid.params.id,
    req.valid.body.text,
  );
  return sendSuccess(res, { data: { reply, conversation: presentConversation(conversation) } });
}

export async function confirm(req, res) {
  const { conversation, booking } = await service.confirmConversation(
    req.user.id,
    req.valid.params.id,
    req.valid.body,
  );
  return sendSuccess(res, {
    statusCode: 201,
    message: 'Booking created',
    data: {
      conversation: presentConversation(conversation),
      booking: presentBooking(booking, 'full'),
    },
  });
}

export async function cancel(req, res) {
  const convo = await service.cancelConversation(req.user.id, req.valid.params.id);
  return sendSuccess(res, {
    message: 'Conversation ended',
    data: { conversation: presentConversation(convo) },
  });
}

export async function removeTranscript(req, res) {
  await service.deleteTranscript(req.user.id, req.valid.params.id);
  return sendSuccess(res, { message: 'Transcript deleted' });
}

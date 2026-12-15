import { sendSuccess } from '../../utils/response.js';
import { recordAudit } from '../admin/audit.service.js';
import * as quotes from '../quotes/quotes.service.js';
import { presentBooking } from './bookings.presenter.js';
import * as service from './bookings.service.js';
import * as uploads from './bookings.uploads.js';

const idOf = (req) => req.valid.params.id;
const done = (res, message, booking, view = 'full') =>
  sendSuccess(res, { message, data: { booking: presentBooking(booking, view) } });

export async function create(req, res) {
  const booking = await service.createBooking(req.user.id, req.valid.body);
  return sendSuccess(res, {
    statusCode: 201,
    message: 'Booking created. Workers can now send you quotes.',
    data: { booking: presentBooking(booking, 'full') },
  });
}

export async function list(req, res) {
  const { items, meta } = await service.listMyBookings(req.user, req.valid.query);
  return sendSuccess(res, { data: { bookings: items }, meta });
}

export async function available(req, res) {
  const { items, meta } = await service.listAvailable(req.user.id, req.valid.query);
  return sendSuccess(res, { data: { bookings: items }, meta });
}

export async function get(req, res) {
  return sendSuccess(res, {
    data: { booking: await service.getBookingForUser(req.user, idOf(req)) },
  });
}

export async function cancel(req, res) {
  const booking = await service.cancelBooking(req.user.id, idOf(req), req.valid.body.reason);
  await recordAudit(req, {
    action: 'booking.cancel',
    entity: { kind: 'Booking', id: booking._id },
  });
  return done(res, 'Booking cancelled', booking);
}

export async function withdraw(req, res) {
  const booking = await service.withdrawFromBooking(req.user.id, idOf(req), req.valid.body.reason);
  await recordAudit(req, {
    action: 'booking.worker_withdraw',
    entity: { kind: 'Booking', id: booking._id },
  });
  return sendSuccess(res, { message: 'You have withdrawn from this booking' });
}

export async function start(req, res) {
  return done(res, 'Job started', await service.startJob(req.user.id, idOf(req)), 'assigned');
}

export async function progress(req, res) {
  const booking = await service.addProgress(req.user.id, idOf(req), req.valid.body);
  return done(res, 'Progress update added', booking, 'assigned');
}

export async function complete(req, res) {
  const booking = await service.completeJob(req.user.id, idOf(req));
  return done(res, 'Marked as finished. Waiting for the customer to confirm.', booking, 'assigned');
}

export async function confirm(req, res) {
  const booking = await service.confirmCompletion(req.user.id, idOf(req));
  await recordAudit(req, {
    action: 'booking.confirm',
    entity: { kind: 'Booking', id: booking._id },
  });
  return done(res, 'Job confirmed as completed', booking);
}

export async function dispute(req, res) {
  const booking = await service.disputeBooking(req.user.id, idOf(req), req.valid.body.reason);
  await recordAudit(req, {
    action: 'booking.dispute',
    entity: { kind: 'Booking', id: booking._id },
  });
  return done(res, 'Dispute opened. Our team will review it.', booking);
}

// ----- quotes nested under a booking -----
export async function createQuote(req, res) {
  const quote = await quotes.createQuote(req.user.id, idOf(req), req.valid.body);
  return sendSuccess(res, { statusCode: 201, message: 'Quote sent', data: { quote } });
}

export async function listQuotes(req, res) {
  const { items, meta } = await quotes.listQuotesForBooking(
    req.user.id,
    idOf(req),
    req.valid.query,
  );
  return sendSuccess(res, { data: { quotes: items }, meta });
}

// ----- admin -----
export async function adminList(req, res) {
  const { items, meta } = await service.listAllForAdmin(req.valid.query);
  return sendSuccess(res, { data: { bookings: items }, meta });
}

export async function adminGet(req, res) {
  return sendSuccess(res, { data: { booking: await service.getForAdmin(idOf(req)) } });
}

// ----- uploads -----
export async function addAttachment(req, res) {
  const attachment = await uploads.addAttachment(req.user.id, idOf(req), req.file);
  return sendSuccess(res, { statusCode: 201, message: 'Photo added', data: { attachment } });
}

export async function removeAttachment(req, res) {
  await uploads.removeAttachment(req.user.id, idOf(req), req.valid.params.fileId);
  return sendSuccess(res, { message: 'Photo removed' });
}

export async function addWorkPhoto(req, res) {
  const photo = await uploads.addWorkPhoto(req.user.id, idOf(req), req.valid.body.kind, req.file);
  return sendSuccess(res, { statusCode: 201, message: 'Work photo added', data: { photo } });
}

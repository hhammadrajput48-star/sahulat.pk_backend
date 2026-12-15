import { sendSuccess } from '../../utils/response.js';
import { recordAudit } from '../admin/audit.service.js';
import { presentBooking } from '../bookings/bookings.presenter.js';
import * as service from './quotes.service.js';

export async function listMine(req, res) {
  const { items, meta } = await service.listMyQuotes(req.user.id, req.valid.query);
  return sendSuccess(res, { data: { quotes: items }, meta });
}

export async function update(req, res) {
  const quote = await service.updateQuote(req.user.id, req.valid.params.id, req.valid.body);
  return sendSuccess(res, { message: 'Quote updated', data: { quote } });
}

export async function withdraw(req, res) {
  const quote = await service.withdrawQuote(req.user.id, req.valid.params.id);
  return sendSuccess(res, { message: 'Quote withdrawn', data: { quote } });
}

export async function reject(req, res) {
  const quote = await service.rejectQuote(req.user.id, req.valid.params.id);
  return sendSuccess(res, { message: 'Quote rejected', data: { quote } });
}

export async function accept(req, res) {
  const { booking, quote } = await service.acceptQuote(req.user.id, req.valid.params.id);
  await recordAudit(req, {
    action: 'quote.accept',
    entity: { kind: 'Booking', id: booking._id },
    changes: { quote: String(quote._id), totalAmountPaisa: quote.amountPaisa },
  });
  return sendSuccess(res, {
    message: 'Quote accepted. The worker has been assigned.',
    data: { booking: presentBooking(booking, 'full'), quote },
  });
}

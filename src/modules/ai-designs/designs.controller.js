import { sendSuccess } from '../../utils/response.js';
import { presentBooking } from '../bookings/bookings.presenter.js';
import { presentDesign } from './designs.presenter.js';
import * as service from './designs.service.js';

export async function create(req, res) {
  const design = await service.createDesign(req.user.id, req.valid.body, req.file);
  return sendSuccess(res, {
    statusCode: 201,
    message: 'Suggestions ready. Budgets are estimates, not final prices.',
    data: { design: presentDesign(design) },
  });
}

export async function list(req, res) {
  const { items, meta } = await service.listDesigns(req.user.id, req.valid.query);
  return sendSuccess(res, { data: { designs: items.map(presentDesign) }, meta });
}

export async function get(req, res) {
  const design = await service.getDesign(req.user.id, req.valid.params.id);
  return sendSuccess(res, { data: { design: presentDesign(design) } });
}

export async function select(req, res) {
  const design = await service.selectSuggestion(
    req.user.id,
    req.valid.params.id,
    req.valid.body.suggestionId,
  );
  return sendSuccess(res, { message: 'Design selected', data: { design: presentDesign(design) } });
}

export async function requestQuote(req, res) {
  const { design, booking } = await service.requestQuote(
    req.user.id,
    req.valid.params.id,
    req.valid.body,
  );
  return sendSuccess(res, {
    statusCode: 201,
    message: 'Quote request created. Workers can now send you quotes.',
    data: { design: presentDesign(design), booking: presentBooking(booking, 'full') },
  });
}

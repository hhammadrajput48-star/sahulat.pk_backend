import { env } from '../../config/env.js';
import { isSandbox, getGateway } from '../../integrations/payments/index.js';
import { AppError } from '../../utils/AppError.js';
import { sendSuccess } from '../../utils/response.js';
import { recordAudit } from '../admin/audit.service.js';
import { presentOrder } from './payments.presenter.js';
import * as service from './payments.service.js';
import { idempotencyKeySchema } from './payments.validators.js';

function requireIdempotencyKey(req) {
  const parsed = idempotencyKeySchema.safeParse(req.get('idempotency-key'));
  if (!parsed.success) {
    throw AppError.badRequest('A valid Idempotency-Key header is required', {
      code: 'IDEMPOTENCY_KEY_REQUIRED',
    });
  }
  return parsed.data;
}

export async function createOrder(req, res) {
  const key = requireIdempotencyKey(req);
  const { order, checkoutUrl, replayed } = await service.createOrder(
    req.user.id,
    req.valid.body,
    key,
  );
  if (!replayed) {
    await recordAudit(req, {
      action: 'payment.order.create',
      entity: { kind: 'PaymentOrder', id: order._id },
      changes: {
        amountPaisa: order.amountPaisa,
        ...(order.booking
          ? { booking: String(order.booking) }
          : { milestone: String(order.milestone) }),
      },
    });
  }
  return sendSuccess(res, {
    statusCode: replayed ? 200 : 201,
    message: 'Payment started. Complete it on the payment page.',
    data: { order: presentOrder(order, { checkoutUrl }) },
  });
}

export async function getOrder(req, res) {
  const order = await service.getMyOrder(req.user.id, req.valid.params.id);
  return sendSuccess(res, { data: { order: presentOrder(order) } });
}

export async function listOrders(req, res) {
  const { items, meta } = await service.listMyOrders(req.user.id, req.valid.query);
  return sendSuccess(res, { data: { orders: items.map((o) => presentOrder(o)) }, meta });
}

// Gateway -> server. No cookies/login: the HMAC signature over the raw body is the only credential.
export async function webhook(req, res) {
  const result = await service.handleWebhook({ rawBody: req.body, headers: req.headers });
  return sendSuccess(res, { message: 'Received', data: { handled: result.handled } });
}

// Development only: simulates the customer finishing (or failing) payment on the gateway page. It goes
// through the exact same signed-webhook path as a real gateway.
export async function sandboxComplete(req, res) {
  if (!isSandbox()) throw AppError.notFound();
  const order = await service.getMyOrder(req.user.id, req.valid.params.id);
  const { rawBody, headers } = getGateway().buildSignedEvent({
    providerOrderId: order.providerOrderId,
    amountPaisa: order.amountPaisa,
    type: req.valid.body.outcome === 'success' ? 'capture' : 'failure',
  });
  const result = await service.handleWebhook({ rawBody, headers });
  const fresh = await service.getMyOrder(req.user.id, order._id);
  return sendSuccess(res, { data: { handled: result.handled, order: presentOrder(fresh) } });
}

// The customer's browser returning from the hosted payment page (POST from the gateway's site). No cookies or
// login: the gateway's signature is the credential. The customer is then sent back to the frontend.
export async function paymentReturn(req, res) {
  const { status, orderId } = await service.handleReturn({
    rawBody: req.body,
    headers: req.headers,
  });
  const url = new URL('/payments/result', env.CLIENT_URL[0]);
  url.searchParams.set('status', status);
  if (orderId) url.searchParams.set('order', orderId);
  return res.redirect(303, url.toString());
}

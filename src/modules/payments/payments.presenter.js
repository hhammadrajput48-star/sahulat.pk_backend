import { gatewayByName } from '../../integrations/payments/index.js';

// Customer-facing view of a payment order. Provider internals (ids used only for reconciliation) stay
// out of the response except the hosted checkout link the customer needs.
export function presentOrder(order, { checkoutUrl } = {}) {
  const json = order.toJSON();
  const open = ['created', 'pending'].includes(json.status);
  return {
    id: json.id,
    booking: json.booking,
    milestone: json.milestone,
    purpose: json.purpose,
    amountPaisa: json.amountPaisa,
    refundedPaisa: json.refundedPaisa,
    currency: json.currency,
    status: json.status,
    expiresAt: json.expiresAt,
    paidAt: json.paidAt,
    createdAt: json.createdAt,
    ...(open && (checkoutUrl ?? json.checkoutUrl)
      ? { checkoutUrl: checkoutUrl ?? json.checkoutUrl }
      : {}),
    // Gateways that need a signed form POST (JazzCash): the frontend submits this form to the gateway.
    ...(open && order.providerOrderId && new Date(json.expiresAt) > new Date()
      ? (() => {
          const form = gatewayByName(order.provider)?.checkoutForm?.(order);
          return form ? { checkoutForm: form } : {};
        })()
      : {}),
  };
}

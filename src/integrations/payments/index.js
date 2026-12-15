import { env } from '../../config/env.js';
import { AppError } from '../../utils/AppError.js';
import { jazzcashGateway } from './jazzcash.gateway.js';
import { sandboxGateway } from './sandbox.gateway.js';

// Adapter registry. A real gateway (JazzCash, Easypaisa, Safepay, PayFast ...) is added by writing one
// more adapter with the same four methods (createCheckout, verifyWebhook, refund, capabilities) and
// registering it here. Verify the provider's real capabilities (refund API, webhooks, settlement) first.
const gateways = { sandbox: sandboxGateway, jazzcash: jazzcashGateway };

// Looks an adapter up by the name stored on an order (null when unknown).
export const gatewayByName = (name) => gateways[name] ?? null;

export function getGateway() {
  const gateway = env.paymentProvider ? gateways[env.paymentProvider] : undefined;
  if (!gateway) {
    throw AppError.serviceUnavailable('Online payments are not available right now', {
      code: 'PAYMENTS_NOT_CONFIGURED',
    });
  }
  return gateway;
}

export const isSandbox = () => env.paymentProvider === 'sandbox';

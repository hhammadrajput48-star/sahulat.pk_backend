import { Router } from 'express';
import { ROLES } from '../../config/constants.js';
import { ADMIN_PERMISSION } from '../../config/enums.js';
import { authenticate } from '../../middleware/authenticate.js';
import { authorize } from '../../middleware/authorize.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { requireVerifiedContact } from '../../middleware/requireVerified.js';
import { validate } from '../../middleware/validate.js';
import { uploadSingle } from '../../middleware/upload.js';
import { idParamsSchema, objectIdSchema } from '../../validators/common.js';
import { z } from 'zod';
import { maxImageBytes } from '../files/files.service.js';
import { compareQuotesQuery, createQuoteBody } from '../quotes/quotes.validators.js';
import * as c from './bookings.controller.js';
import * as v from './bookings.validators.js';

const customer = authorize(ROLES.CUSTOMER);
const worker = authorize(ROLES.WORKER);
const params = validate({ params: idParamsSchema });

const photoParams = z.strictObject({ id: objectIdSchema, fileId: objectIdSchema });

export function createBookingsRouter({ uploadLimiter }) {
  const bookingsRouter = Router();
  bookingsRouter.use(authenticate);

  bookingsRouter.post(
    '/',
    customer,
    requireVerifiedContact,
    validate({ body: v.createBookingBody }),
    c.create,
  );
  bookingsRouter.get(
    '/',
    authorize(ROLES.CUSTOMER, ROLES.WORKER),
    validate({ query: v.listBookingsQuery }),
    c.list,
  );
  // "available" must be declared before "/:id" so it is never read as an id.
  bookingsRouter.get('/available', worker, validate({ query: v.availableQuery }), c.available);
  bookingsRouter.get('/:id', authorize(ROLES.CUSTOMER, ROLES.WORKER), params, c.get);

  bookingsRouter.post(
    '/:id/cancel',
    customer,
    validate({ params: idParamsSchema, body: v.reasonBody }),
    c.cancel,
  );
  bookingsRouter.post('/:id/confirm', customer, params, c.confirm);
  bookingsRouter.post(
    '/:id/dispute',
    customer,
    validate({ params: idParamsSchema, body: v.disputeBody }),
    c.dispute,
  );

  bookingsRouter.post(
    '/:id/withdraw',
    worker,
    validate({ params: idParamsSchema, body: v.reasonBody }),
    c.withdraw,
  );
  bookingsRouter.post('/:id/start', worker, params, c.start);
  bookingsRouter.post(
    '/:id/progress',
    worker,
    validate({ params: idParamsSchema, body: v.progressBody }),
    c.progress,
  );
  bookingsRouter.post('/:id/complete', worker, params, c.complete);

  bookingsRouter.post(
    '/:id/quotes',
    worker,
    requireVerifiedContact,
    validate({ params: idParamsSchema, body: createQuoteBody }),
    c.createQuote,
  );
  bookingsRouter.get(
    '/:id/quotes',
    customer,
    validate({ params: idParamsSchema, query: compareQuotesQuery }),
    c.listQuotes,
  );

  // Uploads: auth + role first, then the per-user upload limiter, then the multipart parser (file is read last).
  const imageUpload = () => uploadSingle({ maxBytes: maxImageBytes() });
  bookingsRouter.post(
    '/:id/attachments',
    customer,
    validate({ params: idParamsSchema }),
    uploadLimiter,
    imageUpload(),
    c.addAttachment,
  );
  bookingsRouter.delete(
    '/:id/attachments/:fileId',
    customer,
    validate({ params: photoParams }),
    c.removeAttachment,
  );
  bookingsRouter.post(
    '/:id/photos',
    worker,
    validate({ params: idParamsSchema }),
    uploadLimiter,
    imageUpload(),
    validate({ body: v.workPhotoBody }),
    c.addWorkPhoto,
  );
  return bookingsRouter;
}

// Admin booking monitoring: needs "bookings.manage" (or "super").
export const adminBookingsRouter = Router();
adminBookingsRouter.use(authenticate, requirePermission(ADMIN_PERMISSION.BOOKINGS));
adminBookingsRouter.get('/', validate({ query: v.adminBookingsQuery }), c.adminList);
adminBookingsRouter.get('/:id', params, c.adminGet);

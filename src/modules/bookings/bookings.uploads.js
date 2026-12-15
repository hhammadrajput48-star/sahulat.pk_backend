import mongoose from 'mongoose';
import { BOOKING_STATUS as S } from '../../config/enums.js';
import { Booking } from '../../models/index.js';
import { AppError } from '../../utils/AppError.js';
import { IMAGE_MIMES, processUpload, removeStored } from '../files/files.service.js';

export const MAX_ATTACHMENTS = 10;
export const MAX_WORK_PHOTOS = 40;
const ATTACH_STATES = [S.OPEN, S.ASSIGNED];
const PHOTO_STATES = [S.ASSIGNED, S.IN_PROGRESS, S.AWAITING_CONFIRMATION];

async function assertOwned(field, userId, id) {
  if (!(await Booking.exists({ _id: id, [field]: userId })))
    throw AppError.notFound('Booking not found');
}

// The booking must still be in an allowed state and have room; otherwise the stored file is deleted again.
async function pushOrCleanup({ filter, push, states, limitMessage, stored }) {
  const updated = await Booking.findOneAndUpdate(
    { ...filter, status: mongoose.trusted({ $in: states }) },
    { $push: push },
    { returnDocument: 'after' },
  );
  if (updated) return updated;
  await removeStored(stored);
  throw AppError.conflict(limitMessage, { code: 'UPLOAD_NOT_ALLOWED' });
}

// ----- photos of the problem, attached by the customer -----
export async function addAttachment(customerId, bookingId, upload) {
  await assertOwned('customer', customerId, bookingId);
  const file = await processUpload(upload, {
    folder: `bookings/${bookingId}`,
    allowed: IMAGE_MIMES,
  });
  const booking = await pushOrCleanup({
    filter: {
      _id: bookingId,
      customer: customerId,
      [`attachments.${MAX_ATTACHMENTS - 1}`]: mongoose.trusted({ $exists: false }),
    },
    push: { attachments: file },
    states: ATTACH_STATES,
    limitMessage: `Photos can only be added to open or assigned bookings, up to ${MAX_ATTACHMENTS}`,
    stored: file,
  });
  return booking.attachments.id(file._id);
}

export async function removeAttachment(customerId, bookingId, fileId) {
  const booking = await Booking.findOne({ _id: bookingId, customer: customerId });
  const file = booking?.attachments.id(fileId);
  if (!file) throw AppError.notFound('Photo not found');

  const updated = await Booking.findOneAndUpdate(
    { _id: bookingId, customer: customerId, status: mongoose.trusted({ $in: ATTACH_STATES }) },
    { $pull: { attachments: { _id: file._id } } },
  );
  if (!updated)
    throw AppError.conflict('Photos can no longer be removed from this booking', {
      code: 'UPLOAD_NOT_ALLOWED',
    });
  await removeStored(file);
}

// ----- before / after / progress photos, taken by the assigned worker -----
export async function addWorkPhoto(workerId, bookingId, kind, upload) {
  await assertOwned('worker', workerId, bookingId);
  const file = await processUpload(upload, {
    folder: `bookings/${bookingId}/work`,
    allowed: IMAGE_MIMES,
  });
  const photoId = new mongoose.Types.ObjectId();
  const booking = await pushOrCleanup({
    filter: {
      _id: bookingId,
      worker: workerId,
      [`workPhotos.${MAX_WORK_PHOTOS - 1}`]: mongoose.trusted({ $exists: false }),
    },
    push: { workPhotos: { _id: photoId, kind, file, uploadedBy: workerId, at: new Date() } },
    states: PHOTO_STATES,
    limitMessage: `Work photos can only be added while the job is active, up to ${MAX_WORK_PHOTOS}`,
    stored: file,
  });
  return booking.workPhotos.id(photoId);
}

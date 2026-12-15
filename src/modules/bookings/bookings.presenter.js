const hide = (obj, paths) => {
  for (const path of paths) {
    const keys = path.split('.');
    let cur = obj;
    for (let i = 0; i < keys.length - 1 && cur; i += 1) cur = cur[keys[i]];
    if (cur && typeof cur === 'object') delete cur[keys.at(-1)];
  }
  return obj;
};

// Who sees what:
//  full     - the customer who owns the booking (and admins)
//  assigned - the worker whose quote was accepted: sees the exact address to do the job
//  limited  - any other worker who may quote: sees only the area, never the exact address or customer
export function presentBooking(booking, view = 'full', extra = {}) {
  const json = booking.toJSON();
  if (view === 'assigned') hide(json, ['sourceAddress']);
  if (view === 'limited') {
    hide(json, [
      'customer',
      'worker',
      'requestedWorker',
      'sourceAddress',
      'attachments',
      'statusHistory',
      'progressUpdates',
      'workPhotos',
      'acceptedQuote',
      'pricing',
      'paymentStatus',
      'address.line1',
      'address.line2',
      'address.postalCode',
      'address.location',
    ]);
  }
  return { ...json, ...extra };
}

export const presentFeedItem = (booking, { quoteCount = 0, myQuote = null } = {}) => ({
  id: booking._id,
  bookingNumber: booking.bookingNumber,
  isDirectRequest: booking.mode === 'direct',
  title: booking.title,
  description: booking.description,
  category: booking.category,
  service: booking.service,
  area: booking.address?.area,
  city: booking.address?.city,
  scheduledFor: booking.scheduledFor,
  isFlexibleSchedule: booking.isFlexibleSchedule,
  budgetPaisa: booking.budgetPaisa,
  expiresAt: booking.expiresAt,
  createdAt: booking.createdAt,
  quoteCount,
  myQuote: myQuote
    ? { id: myQuote._id, status: myQuote.status, amountPaisa: myQuote.amountPaisa }
    : null,
});

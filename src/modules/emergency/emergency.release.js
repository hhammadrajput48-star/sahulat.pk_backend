import { AVAILABILITY, EMERGENCY_STATUS as S } from '../../config/enums.js';
import { EmergencyRequest, WorkerProfile } from '../../models/index.js';

// When an emergency booking ends (completed, cancelled, disputed) the emergency request is closed too, the
// customer may request again, and the worker is available again. Runs inside the caller's transaction.
export async function closeEmergencyForBooking(booking, status, { session }) {
  if (!booking.emergencyRequest) return;
  const now = new Date();
  await EmergencyRequest.updateOne(
    { _id: booking.emergencyRequest, status: S.ASSIGNED },
    {
      $set: { status, ...(status === S.CANCELLED ? { cancelledAt: now } : { completedAt: now }) },
      $unset: { activeKey: 1 },
    },
    { session },
  );
  if (booking.worker) {
    await WorkerProfile.updateOne(
      { user: booking.worker, availability: AVAILABILITY.BUSY },
      { $set: { availability: AVAILABILITY.AVAILABLE } },
      { session },
    );
  }
}

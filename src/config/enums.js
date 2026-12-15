// Single source of truth for every status/type value used by the models and (later) services.
const e = (obj) => Object.freeze(obj);

export const ADMIN_PERMISSION = e({
  USERS: 'users.manage',
  WORKERS_VERIFY: 'workers.verify',
  BOOKINGS: 'bookings.manage',
  FINANCE: 'finance.manage',
  COMPLAINTS: 'complaints.manage',
  CONTENT: 'content.manage',
  AI_MONITOR: 'ai.monitor',
  AUDIT_READ: 'audit.read',
  SUPER: 'super',
});

export const VERIFICATION_LEVEL = e({
  REGISTERED: 'registered',
  DOCUMENTS_SUBMITTED: 'documents_submitted',
  UNDER_REVIEW: 'under_review',
  VERIFIED: 'verified',
  TRUSTED: 'trusted',
});
export const AVAILABILITY = e({ AVAILABLE: 'available', BUSY: 'busy', OFFLINE: 'offline' });
export const DOCUMENT_TYPE = e({
  CNIC_FRONT: 'cnic_front',
  CNIC_BACK: 'cnic_back',
  SELFIE: 'selfie',
  SKILL_CERTIFICATE: 'skill_certificate',
  POLICE_CERTIFICATE: 'police_certificate',
  OTHER: 'other',
});
export const DOCUMENT_STATUS = e({
  PENDING: 'pending',
  APPROVED: 'approved',
  REJECTED: 'rejected',
  EXPIRED: 'expired',
});

export const ADDRESS_LABEL = e({ HOME: 'home', OFFICE: 'office', OTHER: 'other' });
export const PRICING_TYPE = e({
  FIXED: 'fixed',
  HOURLY: 'hourly',
  PER_UNIT: 'per_unit',
  QUOTE_REQUIRED: 'quote_required',
});

export const BOOKING_MODE = e({ OPEN: 'open', DIRECT: 'direct', EMERGENCY: 'emergency' });
export const BOOKING_STATUS = e({
  OPEN: 'open',
  ASSIGNED: 'assigned',
  IN_PROGRESS: 'in_progress',
  AWAITING_CONFIRMATION: 'awaiting_confirmation',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
  DISPUTED: 'disputed',
  EXPIRED: 'expired',
});
export const BOOKING_PAYMENT_STATUS = e({
  UNPAID: 'unpaid',
  PENDING: 'pending',
  PAID: 'paid',
  PARTIALLY_REFUNDED: 'partially_refunded',
  REFUNDED: 'refunded',
});
export const QUOTE_STATUS = e({
  PENDING: 'pending',
  ACCEPTED: 'accepted',
  REJECTED: 'rejected',
  WITHDRAWN: 'withdrawn',
  EXPIRED: 'expired',
});
export const WORK_PHOTO_KIND = e({ BEFORE: 'before', AFTER: 'after', PROGRESS: 'progress' });

export const EMERGENCY_STATUS = e({
  SEARCHING: 'searching',
  ASSIGNED: 'assigned',
  NO_WORKER_FOUND: 'no_worker_found',
  CANCELLED: 'cancelled',
  COMPLETED: 'completed',
  EXPIRED: 'expired',
});
export const EMERGENCY_RESPONSE = e({
  PENDING: 'pending',
  ACCEPTED: 'accepted',
  REJECTED: 'rejected',
  TIMEOUT: 'timeout',
  UNAVAILABLE: 'unavailable',
});
export const ETA_SOURCE = e({
  WORKER_REPORTED: 'worker_reported',
  ROUTING_PROVIDER: 'routing_provider',
});

export const PROJECT_TYPE = e({
  HOME_RENOVATION: 'home_renovation',
  CONSTRUCTION: 'construction',
  OFFICE_RENOVATION: 'office_renovation',
  EVENT_DECORATION: 'event_decoration',
  MULTI_SERVICE: 'multi_service',
});
export const PROJECT_STATUS = e({
  DRAFT: 'draft',
  OPEN: 'open',
  IN_PROGRESS: 'in_progress',
  ON_HOLD: 'on_hold',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
  DISPUTED: 'disputed',
});
export const PARTICIPANT_STATUS = e({ ACTIVE: 'active', REMOVED: 'removed' });
export const TASK_STATUS = e({
  TODO: 'todo',
  IN_PROGRESS: 'in_progress',
  BLOCKED: 'blocked',
  REVIEW: 'review',
  DONE: 'done',
  CANCELLED: 'cancelled',
});
export const TASK_PRIORITY = e({ LOW: 'low', NORMAL: 'normal', HIGH: 'high' });
export const MILESTONE_STATUS = e({
  PENDING: 'pending',
  IN_PROGRESS: 'in_progress',
  SUBMITTED: 'submitted',
  APPROVED: 'approved',
  PAID: 'paid',
  REJECTED: 'rejected',
  DISPUTED: 'disputed',
});
export const PROJECT_FILE_KIND = e({
  PHOTO: 'photo',
  DOCUMENT: 'document',
  BLUEPRINT: 'blueprint',
  RECEIPT: 'receipt',
});

export const PAYMENT_PURPOSE = e({
  BOOKING: 'booking',
  MILESTONE: 'milestone',
  EMERGENCY: 'emergency',
});
export const PAYMENT_ORDER_STATUS = e({
  CREATED: 'created',
  PENDING: 'pending',
  PAID: 'paid',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
  EXPIRED: 'expired',
  PARTIALLY_REFUNDED: 'partially_refunded',
  REFUNDED: 'refunded',
});
export const PAYMENT_TX_TYPE = e({
  AUTHORIZATION: 'authorization',
  CAPTURE: 'capture',
  FAILURE: 'failure',
  REFUND: 'refund',
});
export const PAYMENT_TX_STATUS = e({
  PENDING: 'pending',
  SUCCEEDED: 'succeeded',
  FAILED: 'failed',
});
export const REFUND_STATUS = e({
  REQUESTED: 'requested',
  APPROVED: 'approved',
  REJECTED: 'rejected',
  PROCESSING: 'processing',
  COMPLETED: 'completed',
  FAILED: 'failed',
});
export const REFUND_REASON = e({
  SERVICE_NOT_PROVIDED: 'service_not_provided',
  POOR_QUALITY: 'poor_quality',
  CANCELLED_BY_WORKER: 'cancelled_by_worker',
  DUPLICATE_PAYMENT: 'duplicate_payment',
  COMPLAINT_DECISION: 'complaint_decision',
  OTHER: 'other',
});

export const WALLET_STATUS = e({ ACTIVE: 'active', FROZEN: 'frozen' });
export const WALLET_TX_TYPE = e({
  EARNING: 'earning',
  COMMISSION: 'commission',
  PAYOUT_HOLD: 'payout_hold',
  PAYOUT: 'payout',
  REFUND: 'refund',
  ADJUSTMENT: 'adjustment',
  REVERSAL: 'reversal',
});
export const LEDGER_DIRECTION = e({ CREDIT: 'credit', DEBIT: 'debit' });
export const LEDGER_BUCKET = e({ AVAILABLE: 'available', PENDING: 'pending' });
export const LEDGER_REFERENCE_KIND = e({
  BOOKING: 'booking',
  MILESTONE: 'milestone',
  PAYOUT: 'payout',
  REFUND: 'refund',
  COMPLAINT: 'complaint',
  ADJUSTMENT: 'adjustment',
});
export const COMMISSION_STATUS = e({
  ACCRUED: 'accrued',
  SETTLED: 'settled',
  REVERSED: 'reversed',
  WAIVED: 'waived',
});
export const PAYOUT_STATUS = e({
  REQUESTED: 'requested',
  APPROVED: 'approved',
  PROCESSING: 'processing',
  PAID: 'paid',
  REJECTED: 'rejected',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
});
export const PAYOUT_METHOD = e({
  BANK_TRANSFER: 'bank_transfer',
  JAZZCASH: 'jazzcash',
  EASYPAISA: 'easypaisa',
});

export const EVENT_TYPE = e({
  BIRTHDAY: 'birthday',
  WEDDING: 'wedding',
  ENGAGEMENT: 'engagement',
  OFFICE: 'office',
  OTHER: 'other',
});
export const AI_JOB_STATUS = e({
  PENDING: 'pending',
  PROCESSING: 'processing',
  COMPLETED: 'completed',
  FAILED: 'failed',
});
export const CONVERSATION_STATUS = e({
  ACTIVE: 'active',
  AWAITING_CONFIRMATION: 'awaiting_confirmation',
  CONFIRMED: 'confirmed',
  ABANDONED: 'abandoned',
  EXPIRED: 'expired',
});
export const CALL_STATUS = e({
  QUEUED: 'queued',
  RINGING: 'ringing',
  IN_PROGRESS: 'in_progress',
  COMPLETED: 'completed',
  NO_ANSWER: 'no_answer',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
});

export const COMPLAINT_CATEGORY = e({
  POOR_WORK: 'poor_work',
  NO_SHOW: 'no_show',
  OVERCHARGE: 'overcharge',
  BEHAVIOUR: 'behaviour',
  SAFETY: 'safety',
  PROPERTY_DAMAGE: 'property_damage',
  OTHER: 'other',
});
export const COMPLAINT_STATUS = e({
  SUBMITTED: 'submitted',
  AWAITING_WORKER_RESPONSE: 'awaiting_worker_response',
  UNDER_INVESTIGATION: 'under_investigation',
  RESOLVED: 'resolved',
  APPEALED: 'appealed',
  CLOSED: 'closed',
});
export const COMPLAINT_OUTCOME = e({
  UPHELD: 'upheld',
  PARTIALLY_UPHELD: 'partially_upheld',
  DISMISSED: 'dismissed',
});
export const COMPLAINT_ACTION = e({
  NONE: 'none',
  WARNING: 'warning',
  RESTRICTION: 'restriction',
  SUSPENSION: 'suspension',
  REFUND: 'refund',
  OTHER: 'other',
});
export const APPEAL_STATUS = e({ PENDING: 'pending', UPHELD: 'upheld', REJECTED: 'rejected' });
export const REVIEW_STATUS = e({
  PUBLISHED: 'published',
  HIDDEN: 'hidden',
  FLAGGED: 'flagged',
  REMOVED: 'removed',
});

export const CHAT_TYPE = e({ BOOKING: 'booking', PROJECT: 'project' });
export const MESSAGE_TYPE = e({ TEXT: 'text', IMAGE: 'image', SYSTEM: 'system' });
export const NOTIFICATION_TYPE = e({
  BOOKING: 'booking',
  QUOTE: 'quote',
  EMERGENCY: 'emergency',
  PAYMENT: 'payment',
  REFUND: 'refund',
  PAYOUT: 'payout',
  CHAT: 'chat',
  COMPLAINT: 'complaint',
  REVIEW: 'review',
  PROJECT: 'project',
  VERIFICATION: 'verification',
  SYSTEM: 'system',
});
export const NOTIFICATION_PRIORITY = e({ NORMAL: 'normal', HIGH: 'high' });
export const AUDIT_OUTCOME = e({ SUCCESS: 'success', FAILURE: 'failure', DENIED: 'denied' });

export const values = (obj) => Object.values(obj);

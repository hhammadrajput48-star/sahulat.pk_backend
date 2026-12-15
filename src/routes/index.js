import { Router } from 'express';
import { createAuthRouter } from '../modules/auth/auth.routes.js';
import { usersRouter } from '../modules/users/users.routes.js';
import { addressesRouter } from '../modules/addresses/addresses.routes.js';
import { createWorkersRouter } from '../modules/workers/workers.routes.js';
import {
  adminEmergencyRouter,
  adminJobsRouter,
  createEmergencyRouter,
} from '../modules/emergency/emergency.routes.js';
import { filesRouter } from '../modules/files/files.routes.js';
import { adminWorkerDocumentsRouter } from '../modules/admin/workerDocuments.routes.js';
import { adminBookingsRouter, createBookingsRouter } from '../modules/bookings/bookings.routes.js';
import { quotesRouter } from '../modules/quotes/quotes.routes.js';
import {
  adminCatalogRouter,
  categoriesRouter,
  servicesRouter,
} from '../modules/services/catalog.routes.js';
import { adminRefundsRouter, createPaymentsRouter } from '../modules/payments/payments.routes.js';
import { adminPayoutsRouter, createPayoutsRouter } from '../modules/payouts/payouts.routes.js';
import {
  adminCommissionsRouter,
  commissionsRouter,
} from '../modules/commissions/commissions.routes.js';
import { adminFinanceRouter } from '../modules/admin/finance.routes.js';
import { walletRouter } from '../modules/wallet/wallet.routes.js';
import { adminProjectsRouter, createProjectsRouter } from '../modules/projects/projects.routes.js';
import { projectTasksRouter } from '../modules/project-tasks/tasks.routes.js';
import { milestonesRouter } from '../modules/milestones/milestones.routes.js';
import { adminChatsRouter, createChatsRouter } from '../modules/chats/chats.routes.js';
import { notificationsRouter } from '../modules/notifications/notifications.routes.js';
import { adminAiRouter } from '../modules/ai-admin/aiAdmin.routes.js';
import { createAiDesignsRouter } from '../modules/ai-designs/designs.routes.js';
import { createAiDiagnosisRouter } from '../modules/ai-diagnosis/diagnosis.routes.js';
import { createAiPhoneRouter } from '../modules/ai-phone/phone.routes.js';
import { createAiVoiceRouter } from '../modules/ai-voice/voice.routes.js';
import {
  adminComplaintsRouter,
  createComplaintsRouter,
} from '../modules/complaints/complaints.routes.js';
import { adminReviewsRouter, reviewsRouter } from '../modules/reviews/reviews.routes.js';
import { adminAuditRouter } from '../modules/admin/adminAudit.routes.js';
import { adminDashboardRouter } from '../modules/admin/adminDashboard.routes.js';
import { adminUsersRouter } from '../modules/admin/adminUsers.routes.js';
import { adminVerificationRouter } from '../modules/admin/adminVerification.routes.js';
import { healthRouter } from './health.routes.js';

export function createApiRouter({
  authLimiter,
  uploadLimiter,
  emergencyLimiter,
  paymentLimiter,
  chatLimiter,
  aiLimiter,
}) {
  const router = Router();
  router.use('/health', healthRouter);
  router.use('/auth', createAuthRouter({ authLimiter }));
  router.use('/users', usersRouter);
  router.use('/addresses', addressesRouter);
  router.use('/workers', createWorkersRouter({ uploadLimiter }));
  router.use('/files', filesRouter);
  router.use('/emergency', createEmergencyRouter({ emergencyLimiter }));
  router.use('/categories', categoriesRouter);
  router.use('/services', servicesRouter);
  router.use('/bookings', createBookingsRouter({ uploadLimiter }));
  router.use('/quotes', quotesRouter);
  router.use('/projects', createProjectsRouter({ uploadLimiter }));
  router.use('/project-tasks', projectTasksRouter);
  router.use('/milestones', milestonesRouter);
  router.use('/chats', createChatsRouter({ chatLimiter, uploadLimiter }));
  router.use('/notifications', notificationsRouter);
  router.use('/ai/designs', createAiDesignsRouter({ aiLimiter, uploadLimiter }));
  router.use('/ai/photo-diagnosis', createAiDiagnosisRouter({ aiLimiter, uploadLimiter }));
  router.use('/ai/voice', createAiVoiceRouter({ aiLimiter }));
  router.use('/voice/twilio', createAiPhoneRouter());
  router.use('/admin/ai', adminAiRouter);
  router.use('/complaints', createComplaintsRouter({ uploadLimiter }));
  router.use('/reviews', reviewsRouter);
  router.use('/admin/complaints', adminComplaintsRouter);
  router.use('/admin/reviews', adminReviewsRouter);
  router.use('/admin/users', adminUsersRouter);
  router.use('/admin/worker-verification', adminVerificationRouter);
  router.use('/admin/dashboard', adminDashboardRouter);
  router.use('/admin/audit-logs', adminAuditRouter);
  router.use('/admin/chats', adminChatsRouter);
  router.use('/admin/projects', adminProjectsRouter);
  router.use('/payments', createPaymentsRouter({ paymentLimiter }));
  router.use('/wallet', walletRouter);
  router.use('/payouts', createPayoutsRouter({ paymentLimiter }));
  router.use('/commissions', commissionsRouter);
  router.use('/admin/payouts', adminPayoutsRouter);
  router.use('/admin/refunds', adminRefundsRouter);
  router.use('/admin/finance', adminFinanceRouter);
  router.use('/admin/finance', adminCommissionsRouter);
  router.use('/admin', adminCatalogRouter);
  router.use('/admin/bookings', adminBookingsRouter);
  router.use('/admin/worker-documents', adminWorkerDocumentsRouter);
  router.use('/admin/emergency', adminEmergencyRouter);
  router.use('/admin/jobs', adminJobsRouter);
  // Remaining feature routers are mounted here as each phase is implemented.
  return router;
}

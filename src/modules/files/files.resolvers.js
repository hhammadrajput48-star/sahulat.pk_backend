import mongoose from 'mongoose';
import { ROLES } from '../../config/constants.js';
import { ADMIN_PERMISSION } from '../../config/enums.js';
import {
  AIDesign,
  Booking,
  Chat,
  Complaint,
  ChatMessage,
  Project,
  ProjectFile,
  WorkerDocument,
} from '../../models/index.js';
import { chatAccess } from '../chats/chats.access.js';
import { isActiveParticipant, isOwner } from '../projects/projects.access.js';
import { AppError } from '../../utils/AppError.js';
import { adminHas } from '../../utils/permissions.js';

// A "resolver" answers ONE question: may this user read this file? It returns the file reference, or throws
// 404 (never 403, so nobody can probe which files exist). It runs both when a link is signed AND again when
// the file is downloaded, so access that was revoked in the meantime stops working immediately.
// adminAccess = true marks an admin viewing somebody else's file, which is written to the audit log.

const notFound = () => AppError.notFound('File not found');
const sameId = (a, b) => a !== undefined && a !== null && String(a) === String(b);

async function bookingFor(user, bookingId) {
  const booking = await Booking.findById(bookingId);
  if (!booking) throw notFound();
  const isCustomer = user.role === ROLES.CUSTOMER && sameId(booking.customer, user.id);
  const isAssignedWorker = user.role === ROLES.WORKER && sameId(booking.worker, user.id);
  const isAdmin = adminHas(user, ADMIN_PERMISSION.BOOKINGS);
  if (!isCustomer && !isAssignedWorker && !isAdmin) throw notFound();
  return { booking, adminAccess: isAdmin };
}

export const RESOLVERS = {
  // Photos the customer attached to a booking: the customer, the assigned worker and booking admins.
  'booking.attachment': async (user, bookingId, fileId) => {
    const { booking, adminAccess } = await bookingFor(user, bookingId);
    const file = booking.attachments.id(fileId);
    if (!file) throw notFound();
    return { file, adminAccess };
  },

  // Before/after/progress photos taken by the worker (fileId = the work photo's id).
  'booking.photo': async (user, bookingId, fileId) => {
    const { booking, adminAccess } = await bookingFor(user, bookingId);
    const photo = booking.workPhotos.id(fileId);
    if (!photo) throw notFound();
    return { file: photo.file, adminAccess };
  },

  // Project photos/documents: the project's customer, its active workers (unless the file is customer-only)
  // and booking admins. fileId = the ProjectFile record's id.
  'project.file': async (user, projectId, fileId) => {
    const [project, doc] = await Promise.all([
      Project.findById(projectId),
      ProjectFile.findOne({
        _id: fileId,
        project: projectId,
        deletedAt: mongoose.trusted({ $exists: false }),
      }),
    ]);
    if (!project || !doc) throw notFound();
    const owner = user.role === ROLES.CUSTOMER && isOwner(project, user.id);
    const member =
      user.role === ROLES.WORKER && isActiveParticipant(project, user.id) && !doc.customerOnly;
    const isAdmin = adminHas(user, ADMIN_PERMISSION.BOOKINGS);
    if (!owner && !member && !isAdmin) throw notFound();
    return { file: doc.file, adminAccess: !owner && !member && isAdmin };
  },

  // Photos sent in a chat (parentId = chat id, fileId = message id): current chat members who joined before
  // the photo was sent, and complaint admins (audited).
  'chat.image': async (user, chatId, messageId) => {
    const message = await ChatMessage.findOne({ _id: messageId, chat: chatId });
    if (!message?.attachment) throw notFound();
    if (adminHas(user, ADMIN_PERMISSION.COMPLAINTS) && user.role === ROLES.ADMIN) {
      if (!(await Chat.exists({ _id: chatId }))) throw notFound();
      return { file: message.attachment, adminAccess: true };
    }
    let access;
    try {
      access = await chatAccess(user.id, chatId);
    } catch {
      throw notFound();
    }
    if (message.createdAt < access.since) throw notFound();
    return { file: message.attachment, adminAccess: false };
  },

  // Complaint evidence (customer's and worker's): the customer and worker involved, and complaint admins (audited).
  'complaint.evidence': async (user, complaintId, fileId) => {
    const complaint = await Complaint.findById(complaintId);
    if (!complaint) throw notFound();
    const file = complaint.evidence.id(fileId) ?? complaint.workerResponse?.evidence?.id(fileId);
    if (!file) throw notFound();
    const party =
      (user.role === ROLES.CUSTOMER && sameId(complaint.customer, user.id)) ||
      (user.role === ROLES.WORKER && sameId(complaint.worker, user.id));
    const isAdmin = adminHas(user, ADMIN_PERMISSION.COMPLAINTS);
    if (!party && !isAdmin) throw notFound();
    return { file, adminAccess: !party && isAdmin };
  },

  // The room/venue photo of an AI design: only its customer, and AI-monitoring admins (audited).
  'ai.design': async (user, designId, fileId) => {
    const design = await AIDesign.findById(designId);
    if (!design || String(design.image?._id) !== String(fileId)) throw notFound();
    const owner = user.role === ROLES.CUSTOMER && sameId(design.customer, user.id);
    const isAdmin = adminHas(user, ADMIN_PERMISSION.AI_MONITOR);
    if (!owner && !isAdmin) throw notFound();
    return { file: design.image, adminAccess: !owner && isAdmin };
  },

  // Identity documents (CNIC etc.): only the worker who uploaded them and verification admins.
  'worker.document': async (user, documentId, fileId) => {
    const document = await WorkerDocument.findById(documentId);
    if (!document || !sameId(document.file?._id, fileId)) throw notFound();
    const isOwner = user.role === ROLES.WORKER && sameId(document.user, user.id);
    const isAdmin = adminHas(user, ADMIN_PERMISSION.WORKERS_VERIFY);
    if (!isOwner && !isAdmin) throw notFound();
    return { file: document.file, adminAccess: !isOwner && isAdmin };
  },
};

export const FILE_KINDS = Object.keys(RESOLVERS);

export function resolveFile(user, kind, parentId, fileId) {
  const resolver = RESOLVERS[kind];
  if (!resolver) throw notFound();
  return resolver(user, parentId, fileId);
}

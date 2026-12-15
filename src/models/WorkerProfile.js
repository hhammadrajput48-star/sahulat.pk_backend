import mongoose from 'mongoose';
import { AVAILABILITY, VERIFICATION_LEVEL, values } from '../config/enums.js';
import {
  defineModel,
  fileRefSchema,
  maxItems,
  paisa,
  pointSchema,
  ref,
  schemaOptions,
} from './plugins/fields.js';
import { preventHardDelete } from './plugins/guards.js';

const skillSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    yearsExperience: { type: Number, min: 0, max: 60, default: 0 },
  },
  { _id: false },
);

const workerProfileSchema = new mongoose.Schema(
  {
    user: ref('User', { required: true, unique: true }),
    headline: { type: String, trim: true, maxlength: 120 },
    bio: { type: String, trim: true, maxlength: 1500 },
    profilePhoto: fileRefSchema,
    categories: { type: [ref('Category')], validate: maxItems(10) },
    skills: { type: [skillSchema], validate: maxItems(30) },
    experienceYears: { type: Number, min: 0, max: 60, default: 0 },
    serviceAreas: {
      type: [{ type: String, trim: true, maxlength: 100 }],
      validate: maxItems(40),
    },
    serviceCity: { type: String, trim: true, maxlength: 100, default: 'Karachi' },
    serviceRadiusKm: { type: Number, min: 1, max: 100, default: 15 },
    location: pointSchema,
    locationUpdatedAt: Date,
    // Admin can hide a worker from search (e.g. on suspension) without deleting anything.
    isListed: { type: Boolean, default: true },
    availability: { type: String, enum: values(AVAILABILITY), default: AVAILABILITY.OFFLINE },
    acceptsEmergency: { type: Boolean, default: false },
    hourlyRatePaisa: paisa(),
    // Denormalized for search/sorting; the source of truth is WorkerVerification / Review / Booking.
    verificationLevel: {
      type: String,
      enum: values(VERIFICATION_LEVEL),
      default: VERIFICATION_LEVEL.REGISTERED,
    },
    ratingAverage: { type: Number, min: 0, max: 5, default: 0 },
    ratingCount: { type: Number, min: 0, default: 0, validate: Number.isInteger },
    completedJobs: { type: Number, min: 0, default: 0, validate: Number.isInteger },
    upheldComplaints: { type: Number, min: 0, default: 0, validate: Number.isInteger },
    deletedAt: Date,
  },
  schemaOptions(),
);

workerProfileSchema.index({ location: '2dsphere' });
workerProfileSchema.index({
  categories: 1,
  availability: 1,
  verificationLevel: 1,
  ratingAverage: -1,
});
workerProfileSchema.index({ acceptsEmergency: 1, availability: 1, categories: 1 });
// (one array field per compound index: MongoDB rejects inserts when two indexed fields are both arrays)
workerProfileSchema.index({ serviceAreas: 1, ratingAverage: -1 });
workerProfileSchema.plugin(preventHardDelete);

export const WorkerProfile = defineModel('WorkerProfile', workerProfileSchema);

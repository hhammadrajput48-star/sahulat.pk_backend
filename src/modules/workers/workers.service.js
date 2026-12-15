import mongoose from 'mongoose';
import { USER_STATUS } from '../../config/constants.js';
import { VERIFICATION_LEVEL } from '../../config/enums.js';
import { Category, WorkerProfile } from '../../models/index.js';
import { AppError } from '../../utils/AppError.js';
import { toPoint } from '../../utils/geo.js';
import { pageMeta, toPagination } from '../../utils/pagination.js';

async function ownProfile(userId) {
  const profile = await WorkerProfile.findOne({ user: userId, deletedAt: null });
  if (!profile) throw AppError.notFound('Worker profile not found');
  return profile;
}

export const getOwnProfile = ownProfile;

export async function updateOwnProfile(userId, data) {
  const profile = await ownProfile(userId);

  if (data.categories) {
    const unique = [...new Set(data.categories)];
    const found = await Category.countDocuments({
      _id: mongoose.trusted({ $in: unique }),
      isActive: true,
    });
    if (found !== unique.length) {
      throw AppError.unprocessable('Validation failed', [
        {
          field: 'body.categories',
          message: 'One or more categories do not exist or are inactive',
        },
      ]);
    }
    data.categories = unique;
  }

  Object.assign(profile, data);
  await profile.save();
  return profile;
}

export async function setLocation(userId, coordinates) {
  const profile = await ownProfile(userId);
  profile.location = toPoint(coordinates);
  profile.locationUpdatedAt = new Date();
  await profile.save();
  return profile;
}

export async function setAvailability(userId, availability) {
  const profile = await ownProfile(userId);
  profile.availability = availability;
  await profile.save();
  return profile;
}

// Public view: no contact details, no exact location, no documents.
export function toPublicWorker(profile) {
  return {
    id: profile._id,
    userId: profile.user._id,
    fullName: profile.user.fullName,
    headline: profile.headline,
    bio: profile.bio,
    categories: profile.categories,
    skills: profile.skills,
    experienceYears: profile.experienceYears,
    serviceAreas: profile.serviceAreas,
    serviceCity: profile.serviceCity,
    availability: profile.availability,
    acceptsEmergency: profile.acceptsEmergency,
    hourlyRatePaisa: profile.hourlyRatePaisa,
    verificationLevel: profile.verificationLevel,
    ratingAverage: profile.ratingAverage,
    ratingCount: profile.ratingCount,
    completedJobs: profile.completedJobs,
  };
}

const isVisible = (profile) => profile.user && profile.user.status === USER_STATUS.ACTIVE;

export async function getPublicProfile(id) {
  const profile = await WorkerProfile.findOne({
    _id: id,
    isListed: true,
    deletedAt: null,
  }).populate('user', 'fullName status');
  if (!profile || !isVisible(profile)) throw AppError.notFound('Worker not found');
  return toPublicWorker(profile);
}

export async function searchWorkers(query) {
  const { page, limit, category, area, minRating, verifiedOnly, availability } = query;
  const filter = { isListed: true, deletedAt: null };
  if (category) filter.categories = category;
  if (area) filter.serviceAreas = area;
  if (availability) filter.availability = availability;
  if (minRating !== undefined) filter.ratingAverage = mongoose.trusted({ $gte: minRating });
  if (verifiedOnly) {
    filter.verificationLevel = mongoose.trusted({
      $in: [VERIFICATION_LEVEL.VERIFIED, VERIFICATION_LEVEL.TRUSTED],
    });
  }

  const { skip } = toPagination({ page, limit });
  const [profiles, total] = await Promise.all([
    WorkerProfile.find(filter)
      .sort({ ratingAverage: -1, completedJobs: -1, _id: 1 })
      .skip(skip)
      .limit(limit)
      .populate('user', 'fullName status'),
    WorkerProfile.countDocuments(filter),
  ]);
  return {
    items: profiles.filter(isVisible).map(toPublicWorker),
    meta: pageMeta({ page, limit, total }),
  };
}

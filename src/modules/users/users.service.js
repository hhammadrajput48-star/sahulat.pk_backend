import { User } from '../../models/index.js';
import { AppError } from '../../utils/AppError.js';

export async function getProfile(userId) {
  const user = await User.findById(userId);
  if (!user) throw AppError.notFound('User not found');
  return user;
}

export async function updateProfile(userId, { fullName }) {
  const user = await getProfile(userId);
  if (fullName !== undefined) user.fullName = fullName;
  await user.save();
  return user;
}

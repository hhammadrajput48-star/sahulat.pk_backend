import mongoose from 'mongoose';
import { Category, Service } from '../../models/index.js';
import { AppError } from '../../utils/AppError.js';
import { pageMeta, toPagination } from '../../utils/pagination.js';
import { withTransaction } from '../../utils/transaction.js';

const fieldError = (field, message) =>
  AppError.unprocessable('Validation failed', [{ field: `body.${field}`, message }]);

// ASCII slug from a name; an Urdu-only name needs an explicit slug.
export function slugify(text) {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

const resolveSlug = (slug, name) => {
  const value = slug ?? slugify(name);
  if (!value) throw fieldError('slug', 'A slug is required when the name has no Latin letters');
  return value;
};

// ---------- categories ----------

export async function listActiveCategories() {
  return Category.find({ isActive: true }).sort({ sortOrder: 1, name: 1 });
}

export async function getActiveCategory(id) {
  const category = await Category.findOne({ _id: id, isActive: true });
  if (!category) throw AppError.notFound('Category not found');
  return category;
}

export async function listCategoriesForAdmin({ page, limit, includeInactive }) {
  const filter = includeInactive ? {} : { isActive: true };
  const { skip } = toPagination({ page, limit });
  const [items, total] = await Promise.all([
    Category.find(filter).sort({ sortOrder: 1, name: 1 }).skip(skip).limit(limit),
    Category.countDocuments(filter),
  ]);
  return { items, meta: pageMeta({ page, limit, total }) };
}

async function assertValidParent(parentId, selfId) {
  if (String(parentId) === String(selfId))
    throw fieldError('parent', 'A category cannot be its own parent');
  const parent = await Category.findById(parentId);
  if (!parent) throw fieldError('parent', 'Parent category does not exist');
  if (parent.parent) throw fieldError('parent', 'Categories can only be nested one level deep');
}

export async function createCategory(data) {
  if (data.parent) await assertValidParent(data.parent);
  return Category.create({ ...data, slug: resolveSlug(data.slug, data.name) });
}

export async function updateCategory(id, data) {
  const category = await Category.findById(id);
  if (!category) throw AppError.notFound('Category not found');
  if (data.parent) await assertValidParent(data.parent, id);

  const deactivating = data.isActive === false && category.isActive;
  Object.assign(category, data);

  if (!deactivating) {
    await category.save();
    return category;
  }
  // Hiding a category also hides its services, together or not at all.
  await withTransaction(async (session) => {
    await category.save({ session });
    await Service.updateMany(
      { category: category._id },
      { $set: { isActive: false } },
      { session },
    );
  });
  return category;
}

// ---------- services ----------

async function assertActiveCategory(categoryId) {
  if (!(await Category.exists({ _id: categoryId, isActive: true }))) {
    throw fieldError('category', 'Category does not exist or is inactive');
  }
}

export async function listActiveServices({ page, limit, category, q }) {
  const activeCategoryIds = category
    ? (await Category.exists({ _id: category, isActive: true }))
      ? [category]
      : []
    : await Category.find({ isActive: true }).distinct('_id');

  const filter = { isActive: true, category: mongoose.trusted({ $in: activeCategoryIds }) };
  if (q) filter.$text = mongoose.trusted({ $search: q });

  const { skip } = toPagination({ page, limit });
  const query = Service.find(filter);
  const [items, total] = await Promise.all([
    (q ? query.sort({ score: { $meta: 'textScore' } }) : query.sort({ name: 1 }))
      .skip(skip)
      .limit(limit),
    Service.countDocuments(filter),
  ]);
  return { items, meta: pageMeta({ page, limit, total }) };
}

export async function getActiveService(id) {
  const service = await Service.findOne({ _id: id, isActive: true });
  if (!service || !(await Category.exists({ _id: service.category, isActive: true }))) {
    throw AppError.notFound('Service not found');
  }
  return service;
}

export async function listServicesForAdmin({ page, limit, includeInactive, category }) {
  const filter = {};
  if (!includeInactive) filter.isActive = true;
  if (category) filter.category = category;
  const { skip } = toPagination({ page, limit });
  const [items, total] = await Promise.all([
    Service.find(filter).sort({ name: 1 }).skip(skip).limit(limit),
    Service.countDocuments(filter),
  ]);
  return { items, meta: pageMeta({ page, limit, total }) };
}

export async function createService(data) {
  await assertActiveCategory(data.category);
  return Service.create({ ...data, slug: resolveSlug(data.slug, data.name) });
}

export async function updateService(id, data) {
  const service = await Service.findById(id);
  if (!service) throw AppError.notFound('Service not found');
  if (data.category) await assertActiveCategory(data.category);
  if (
    data.isActive === true &&
    !(await Category.exists({ _id: data.category ?? service.category, isActive: true }))
  ) {
    throw fieldError('isActive', 'Activate the category first');
  }
  Object.assign(service, data);
  await service.save();
  return service;
}

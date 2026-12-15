import { sendSuccess } from '../../utils/response.js';
import { recordAudit } from '../admin/audit.service.js';
import * as catalog from './catalog.service.js';

// ----- public (browse) -----
export async function listCategories(_req, res) {
  return sendSuccess(res, { data: { categories: await catalog.listActiveCategories() } });
}
export async function getCategory(req, res) {
  return sendSuccess(res, {
    data: { category: await catalog.getActiveCategory(req.valid.params.id) },
  });
}
export async function listServices(req, res) {
  const { items, meta } = await catalog.listActiveServices(req.valid.query);
  return sendSuccess(res, { data: { services: items }, meta });
}
export async function getService(req, res) {
  return sendSuccess(res, {
    data: { service: await catalog.getActiveService(req.valid.params.id) },
  });
}

// ----- admin (content.manage) -----
export async function adminListCategories(req, res) {
  const { items, meta } = await catalog.listCategoriesForAdmin(req.valid.query);
  return sendSuccess(res, { data: { categories: items }, meta });
}
export async function adminCreateCategory(req, res) {
  const category = await catalog.createCategory(req.valid.body);
  await recordAudit(req, {
    action: 'category.create',
    entity: { kind: 'Category', id: category._id },
    changes: req.valid.body,
  });
  return sendSuccess(res, { statusCode: 201, message: 'Category created', data: { category } });
}
export async function adminUpdateCategory(req, res) {
  const category = await catalog.updateCategory(req.valid.params.id, req.valid.body);
  await recordAudit(req, {
    action: 'category.update',
    entity: { kind: 'Category', id: category._id },
    changes: req.valid.body,
  });
  return sendSuccess(res, { message: 'Category updated', data: { category } });
}
export async function adminListServices(req, res) {
  const { items, meta } = await catalog.listServicesForAdmin(req.valid.query);
  return sendSuccess(res, { data: { services: items }, meta });
}
export async function adminCreateService(req, res) {
  const service = await catalog.createService(req.valid.body);
  await recordAudit(req, {
    action: 'service.create',
    entity: { kind: 'Service', id: service._id },
    changes: req.valid.body,
  });
  return sendSuccess(res, { statusCode: 201, message: 'Service created', data: { service } });
}
export async function adminUpdateService(req, res) {
  const service = await catalog.updateService(req.valid.params.id, req.valid.body);
  await recordAudit(req, {
    action: 'service.update',
    entity: { kind: 'Service', id: service._id },
    changes: req.valid.body,
  });
  return sendSuccess(res, { message: 'Service updated', data: { service } });
}

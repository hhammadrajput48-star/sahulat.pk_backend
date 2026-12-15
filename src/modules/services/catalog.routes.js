import { Router } from 'express';
import { ADMIN_PERMISSION } from '../../config/enums.js';
import { authenticate } from '../../middleware/authenticate.js';
import { requirePermission } from '../../middleware/requirePermission.js';
import { validate } from '../../middleware/validate.js';
import { idParamsSchema } from '../../validators/common.js';
import * as c from './catalog.controller.js';
import * as v from './catalog.validators.js';

// Public browsing: no login needed (this is the storefront).
export const categoriesRouter = Router();
categoriesRouter.get('/', c.listCategories);
categoriesRouter.get('/:id', validate({ params: idParamsSchema }), c.getCategory);

export const servicesRouter = Router();
servicesRouter.get('/', validate({ query: v.listServicesQuery }), c.listServices);
servicesRouter.get('/:id', validate({ params: idParamsSchema }), c.getService);

// Admin management: needs the "content.manage" permission (or "super").
// Each group is its own router and the guard is applied with router.use() INSIDE it, so every route in the
// group is protected by construction (a new route cannot forget the guard) and the guard cannot leak onto
// other /admin/* routers because each group is mounted on its own path prefix.
const guard = [authenticate, requirePermission(ADMIN_PERMISSION.CONTENT)];

const adminCategories = Router();
adminCategories.use(...guard);
adminCategories.get('/', validate({ query: v.adminListQuery }), c.adminListCategories);
adminCategories.post('/', validate({ body: v.createCategoryBody }), c.adminCreateCategory);
adminCategories.patch(
  '/:id',
  validate({ params: idParamsSchema, body: v.updateCategoryBody }),
  c.adminUpdateCategory,
);

const adminServices = Router();
adminServices.use(...guard);
adminServices.get('/', validate({ query: v.adminListQuery }), c.adminListServices);
adminServices.post('/', validate({ body: v.createServiceBody }), c.adminCreateService);
adminServices.patch(
  '/:id',
  validate({ params: idParamsSchema, body: v.updateServiceBody }),
  c.adminUpdateService,
);

export const adminCatalogRouter = Router();
adminCatalogRouter.use('/categories', adminCategories);
adminCatalogRouter.use('/services', adminServices);

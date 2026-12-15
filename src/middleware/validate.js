import { AppError } from '../utils/AppError.js';

// Usage: validate({ body: schema, query: schema, params: schema })
// Parsed (typed, stripped) data is placed on req.valid; handlers must use req.valid, not raw req.body.
// Use z.strictObject for bodies so unknown fields are rejected (mass-assignment protection).
export const validate = (schemas) => {
  const middleware = (req, _res, next) => {
    const valid = {};
    for (const key of ['params', 'query', 'body']) {
      const schema = schemas[key];
      if (!schema) continue;
      const result = schema.safeParse(req[key] ?? {});
      if (!result.success) {
        const details = result.error.issues.map((i) => ({
          field: [key, ...i.path].join('.'),
          message: i.message,
        }));
        return next(AppError.unprocessable('Validation failed', details));
      }
      valid[key] = result.data;
    }
    // Merge, so several validate() calls on one route (e.g. params before an upload, body after it) all survive.
    req.valid = { ...req.valid, ...valid };
    return next();
  };
  // The schemas are attached for the API documentation generator; they have no effect at runtime.
  middleware.schemas = schemas;
  return middleware;
};

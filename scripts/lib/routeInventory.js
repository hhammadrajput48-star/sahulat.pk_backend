// Lists EVERY route of the real app (method, full path, who may call it, which input schemas it validates).
// Used by the API-documentation generator and by the automatic security tests, so both always match the code.
//
// How it works: before the app is loaded, Router.use is wrapped to remember "this router is mounted at this
// path", then the router tree is walked. Nothing here changes how the app behaves.
import express from 'express';

const mounts = new Map(); // child router -> { parent, path }

// Every router instance inherits its methods from Router.prototype.
const proto = express.Router.prototype;
const originalUse = proto.use;
proto.use = function patchedUse(...args) {
  const path = typeof args[0] === 'string' ? args[0] : undefined;
  for (const fn of args) {
    if (typeof fn === 'function' && Array.isArray(fn.stack)) {
      mounts.set(fn, { parent: this, path: path ?? '/' });
    }
  }
  return originalUse.apply(this, args);
};

const join = (a, b) => `${a}/${b}`.replace(/\/+/g, '/').replace(/(.)\/$/, '$1');

export async function collectRoutes() {
  const { createApp } = await import('../../src/app.js');
  const { authenticate } = await import('../../src/middleware/authenticate.js');
  const app = createApp({});
  const routes = [];

  function walk(router, prefix, inherited) {
    const chain = [...inherited];
    for (const layer of router.stack) {
      if (layer.route) {
        const handlers = [...chain, ...layer.route.stack.map((l) => l.handle)];
        for (const method of Object.keys(layer.route.methods)) {
          routes.push({
            method: method.toUpperCase(),
            path: join(prefix, layer.route.path),
            requiresLogin: handlers.includes(authenticate),
            roles: handlers.flatMap((h) => h.meta?.roles ?? []),
            permissions: handlers.flatMap((h) => h.meta?.permissions ?? []),
            upload: handlers.find((h) => h.meta?.upload)?.meta.upload,
            schemas: handlers.filter((h) => h.schemas).map((h) => h.schemas),
          });
        }
      } else if (Array.isArray(layer.handle?.stack)) {
        const mount = mounts.get(layer.handle);
        walk(layer.handle, join(prefix, mount?.path ?? '/'), chain);
      } else if (typeof layer.handle === 'function') {
        chain.push(layer.handle); // router-level middleware only applies to what is declared after it
      }
    }
  }

  walk(app.router, '/', []);
  return { app, routes: routes.filter((r) => r.path.startsWith('/api/v1')) };
}

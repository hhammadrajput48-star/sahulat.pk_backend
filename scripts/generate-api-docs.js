// Generates docs/openapi.json (OpenAPI 3.1) and docs/API.md from the REAL routes and their Zod schemas, so the
// documentation can never drift from the code.   Run:  npm run docs:generate
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// The app is only loaded to read its routes: nothing connects to MongoDB or Redis. Harmless placeholder
// settings are used when the real ones are not set, and nothing is written outside docs/.
const placeholders = {
  NODE_ENV: 'test',
  SKIP_DOTENV: 'true',
  STORAGE_DRIVER: 'local',
  MONGODB_URI: 'mongodb://127.0.0.1:1/docs',
  REDIS_URL: 'redis://127.0.0.1:1',
  JWT_SECRET: 'docs-only-jwt-secret-that-is-long-enough-123456',
  COOKIE_SECRET: 'docs-only-cookie-secret-long-enough-1234567',
  CLIENT_URL: 'http://localhost:3000',
};
for (const [k, v] of Object.entries(placeholders)) process.env[k] = v;

const { z } = await import('zod');
const { collectRoutes } = await import('./lib/routeInventory.js');

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { routes } = await collectRoutes();

const toJson = (schema) => {
  try {
    const out = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' });
    delete out.$schema;
    return out;
  } catch {
    return { type: 'object' };
  }
};
const merged = (key, r) =>
  r.schemas
    .map((s) => s[key])
    .filter(Boolean)
    .at(-1);
const openapiPath = (p) => p.replace(/:([A-Za-z]+)/g, '{$1}').replace('/api/v1', '');
const tagOf = (p) => {
  const parts = p.replace('/api/v1/', '').split('/');
  return parts[0] === 'admin' ? `admin/${parts[1] ?? ''}`.replace(/\/$/, '') : parts[0];
};
const who = (r) => {
  if (!r.requiresLogin) return 'public';
  if (r.permissions.length) return `admin: ${[...new Set(r.permissions)].join(' or ')}`;
  if (r.roles.length) return [...new Set(r.roles)].join(', ');
  return 'any logged-in user (own data only)';
};

const errorSchema = {
  type: 'object',
  properties: {
    success: { const: false },
    message: { type: 'string' },
    code: { type: 'string' },
    details: { type: 'array', items: { type: 'object' } },
  },
};
const errorResponse = (description) => ({
  description,
  content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
});

const paths = {};
const summaryRows = new Map();

for (const r of routes) {
  const body = merged('body', r);
  const query = merged('query', r);
  const params = merged('params', r);
  const pathParams = [...r.path.matchAll(/:([A-Za-z]+)/g)].map((m) => m[1]);
  const paramSchema = params ? toJson(params) : undefined;

  const parameters = [
    ...pathParams.map((name) => ({
      name,
      in: 'path',
      required: true,
      schema: paramSchema?.properties?.[name] ?? { type: 'string' },
    })),
    ...Object.entries(query ? (toJson(query).properties ?? {}) : {}).map(([name, schema]) => ({
      name,
      in: 'query',
      required: (toJson(query).required ?? []).includes(name),
      schema,
    })),
  ];

  let requestBody;
  if (r.upload) {
    const fields = body ? toJson(body) : { type: 'object', properties: {} };
    requestBody = {
      required: true,
      content: {
        'multipart/form-data': {
          schema: {
            ...fields,
            properties: {
              ...(fields.properties ?? {}),
              [r.upload.field]: { type: 'string', format: 'binary' },
            },
            required: [...(fields.required ?? []), r.upload.field],
          },
        },
      },
    };
  } else if (body) {
    requestBody = { required: true, content: { 'application/json': { schema: toJson(body) } } };
  }

  const op = {
    tags: [tagOf(r.path)],
    summary: `${r.method} ${openapiPath(r.path)}`,
    description: `Access: ${who(r)}.`,
    ...(r.requiresLogin ? { security: [{ cookieAuth: [] }] } : { security: [] }),
    ...(r.roles.length ? { 'x-roles': [...new Set(r.roles)] } : {}),
    ...(r.permissions.length ? { 'x-permissions': [...new Set(r.permissions)] } : {}),
    ...(parameters.length ? { parameters } : {}),
    ...(requestBody ? { requestBody } : {}),
    responses: {
      200: { description: 'Success: { success: true, message, data, meta? }' },
      ...(r.requiresLogin
        ? { 401: errorResponse('Not logged in'), 403: errorResponse('Role/permission missing') }
        : {}),
      404: errorResponse('Not found (also returned for things the user may not see)'),
      422: errorResponse('Validation failed'),
      429: errorResponse('Rate limit'),
    },
  };
  const key = openapiPath(r.path);
  (paths[key] ??= {})[r.method.toLowerCase()] = op;

  const bodyFields = body ? Object.keys(toJson(body).properties ?? {}) : [];
  const required = new Set(body ? (toJson(body).required ?? []) : []);
  const input = [
    ...bodyFields.map((f) => (required.has(f) ? `**${f}**` : f)),
    ...(r.upload ? [`file(${r.upload.field})`] : []),
    ...(query ? Object.keys(toJson(query).properties ?? {}).map((q) => `?${q}`) : []),
  ].join(', ');
  const tag = tagOf(r.path);
  if (!summaryRows.has(tag)) summaryRows.set(tag, []);
  summaryRows
    .get(tag)
    .push(`| ${r.method} | \`${openapiPath(r.path)}\` | ${who(r)} | ${input || ' '} |`);
}

const openapi = {
  openapi: '3.1.0',
  info: {
    title: 'Sahulat.pk API',
    version: JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version,
    description:
      'Home services marketplace for Karachi. Login uses HttpOnly cookies (no tokens in JavaScript). ' +
      'Every state-changing request from a browser must come from an allowed Origin. Money is always an integer in paisa. ' +
      'Generated from the code by `npm run docs:generate`.',
  },
  servers: [{ url: '/api/v1' }],
  components: {
    securitySchemes: { cookieAuth: { type: 'apiKey', in: 'cookie', name: 'access_token' } },
    schemas: { Error: errorSchema },
  },
  paths,
};
fs.mkdirSync(path.join(root, 'docs'), { recursive: true });
fs.writeFileSync(path.join(root, 'docs/openapi.json'), `${JSON.stringify(openapi, null, 2)}\n`);

const lines = [
  '# API reference (generated)',
  '',
  '> Generated from the real routes by `npm run docs:generate`. Do not edit by hand. The machine-readable version is `openapi.json`.',
  '',
  `Base URL: \`/api/v1\` · ${routes.length} endpoints.`,
  '',
  '**Conventions:** login is by HttpOnly cookie · bodies are JSON (uploads are multipart) · money is integer paisa · ' +
    'lists take `?page=&limit=` and return `meta` · errors are `{ success:false, message, code, details? }` · ' +
    'unknown body fields are rejected (422) · bold = required field.',
  '',
];
for (const [tag, rows] of [...summaryRows].sort(([a], [b]) => a.localeCompare(b))) {
  lines.push(`## ${tag}`, '', '| Method | Path | Who | Input |', '|---|---|---|---|', ...rows, '');
}
fs.writeFileSync(path.join(root, 'docs/API.md'), `${lines.join('\n')}\n`);
console.log(`Wrote docs/openapi.json and docs/API.md (${routes.length} endpoints).`);
process.exit(0);

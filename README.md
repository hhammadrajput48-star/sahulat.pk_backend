# Home Services Platform: Backend

Node.js 20+ (ES modules) · Express 5 · MongoDB (Mongoose) · Redis

## Setup

1. `npm install`
2. `cp .env.example .env` (Windows: `copy .env.example .env`) and fill in `MONGODB_URI`, `JWT_SECRET`, `COOKIE_SECRET`
   (generate each secret separately: `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`)
3. Redis: `docker compose up -d redis`, or set `REDIS_URL` to a Redis Cloud/Upstash URL
4. `npm run db:indexes` creates collections and indexes in MongoDB (run `npm run db:indexes -- check` to compare)
5. `npm run dev` then open http://localhost:5000/api/v1/health

## Service categories

`npm run db:seed` creates the 10 platform categories (Electrician, Plumber, ...). Safe to run repeatedly.

## First admin

Admins cannot register through the API. Create the first one with `npm run admin:create`
(the email, name and password are passed as environment variables; see the header of `scripts/create-admin.js`).

## Emergency bookings and background jobs

Emergency dispatch runs on Redis + BullMQ. The server starts a worker automatically (`RUN_WORKERS=true`); set
`RUN_WORKERS=false` on API-only instances and run the worker elsewhere if you scale out. A repeatable "sweeper"
job re-checks every minute, so a lost job or a Redis restart never leaves a customer waiting. The emergency fees
in `.env` (`EMERGENCY_VISIT_FEE_PAISA`, `EMERGENCY_SURCHARGE_PAISA`) are placeholders: set your real values.
BullMQ needs Redis with `maxmemory-policy noeviction` (the provided docker-compose.yml sets it).

## File uploads and storage

Photos and documents are validated by their real content, re-encoded (EXIF/GPS removed) and stored privately. Nothing
is ever public: a file is opened with a short-lived, user-bound signed link (`POST /api/v1/files/sign`, then
`GET /api/v1/files/:token`), and access is re-checked on every download.

- `STORAGE_DRIVER=local` keeps files in `UPLOAD_DIR` (default `./storage`, never served statically). Good for development.
- `STORAGE_DRIVER=cloudinary` (needs the three `CLOUDINARY_*` values) is for production. After configuring it, run
  `npm run storage:check` to verify it against your account: it stores, reads back and deletes a test image and PDF.
- Production must choose the driver explicitly. Uploaded files are not virus-scanned.

## MongoDB requirement

Quote acceptance, cancellation and similar multi-step changes use MongoDB **transactions**, which need a replica set.
MongoDB Atlas is always a replica set. A plain local standalone `mongod` will NOT work for these endpoints.

## Tests

Tests are fully isolated: they never read your `.env` and never touch Atlas, Cloudinary, SMTP or your real Redis
(`vitest.config.js` pins everything, and the tests refuse to start if the environment points at real services).

`npm test` runs against a temporary real MongoDB (downloaded once by mongodb-memory-server on the first run, so the
first run is slow). No Atlas data is touched.

## Development notes

- In development, emails and SMS (verification / password-reset codes) are printed to the server console.
  In production, email needs `SMTP_*` + `EMAIL_FROM`; SMS delivery is not configured yet.

## Documentation, security checks and deployment

- `docs/API.md` / `docs/openapi.json`: all endpoints, generated from the code (`npm run docs:generate`)
- `docs/API_TESTING.md`: curl examples
- `docs/SECURITY.md`: security requirements mapped to code and tests
- `docs/DEPLOYMENT.md`: production guide and go-live checklist
- `npm run audit:prod`: checks dependencies for known vulnerabilities
- `Dockerfile`, `docker-compose.prod.yml`, `.github/workflows/ci.yml`: deployment and CI (Docker files not yet built in the dev sandbox)

## Payments, virus scan and phone assistant

- `PAYMENT_PROVIDER=jazzcash` (real) or `sandbox` (development). See `docs/DEPLOYMENT.md` section 4.
- `docker compose up -d clamav` and `VIRUS_SCAN=clamav` scan every upload.
- `TWILIO_AUTH_TOKEN` switches on the incoming-call assistant (`/api/v1/voice/twilio/*`).
- `npm run check:imports` imports every source file under plain Node.

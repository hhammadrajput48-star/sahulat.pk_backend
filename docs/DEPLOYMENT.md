# Deployment guide (Sahulat.pk backend)

> Status honesty: the Docker image and compose files were written but **not built/run** in the development sandbox (no Docker daemon). Build once on your own machine and fix anything it reports before going live.
> The JazzCash, ClamAV and Twilio integrations are covered by automatic tests that use simulated partners. They have **never talked to the real JazzCash, a real ClamAV daemon or real Twilio**. Section 4 lists exactly what you must try yourself.

## 1. What you need

- A server (VPS) with Docker, or any host that runs Node 22.
- **MongoDB Atlas** cluster (replica set is required: transactions are used for money).
- Redis 7 (included in `docker-compose.prod.yml`). It must use `maxmemory-policy noeviction`.
- A domain + HTTPS (Nginx or Caddy in front of the API).
- Cloudinary account (file storage), SMTP account (emails/OTP).

## 2. MongoDB Atlas

1. Create a **dedicated database user** for this app (not your admin login) with readWrite on one database only.
2. Network Access: allow only your server IP (never 0.0.0.0/0).
3. Turn on backups.
4. Put the connection string in `MONGODB_URI`.

## 3. Environment (`.env.production`, never committed)

Copy `.env.example` to `.env.production` and fill every value. Production **refuses to start** when something unsafe is missing.

| Variable                      | Rule                                                                                                                                                                        |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                    | `production`                                                                                                                                                                |
| `JWT_SECRET`, `COOKIE_SECRET` | 32+ random characters each, different from each other (`node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`)                                          |
| `DATA_ENCRYPTION_KEY`         | 32 random bytes, base64 (`node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`). **Losing it makes encrypted data unreadable: back it up.**         |
| `CLIENT_URL`                  | your real https frontend URL(s)                                                                                                                                             |
| `MONGODB_URI`, `REDIS_URL`    | from Atlas / compose                                                                                                                                                        |
| `STORAGE_DRIVER`              | `cloudinary` + `CLOUDINARY_*`                                                                                                                                               |
| `SMTP_*`                      | real SMTP, otherwise users get no emails/OTP                                                                                                                                |
| `TRUST_PROXY`                 | `1` when behind one proxy (Nginx/Caddy), so rate limits see the real IP                                                                                                     |
| `RUN_WORKERS`                 | `true` on exactly one process (queues/expiry jobs)                                                                                                                          |
| `PAYMENT_PROVIDER`            | `jazzcash` in production (`sandbox` is refused). Needs `JAZZCASH_MERCHANT_ID`, `JAZZCASH_PASSWORD`, `JAZZCASH_INTEGRITY_SALT`, `JAZZCASH_CHECKOUT_URL` and `API_PUBLIC_URL` |
| `API_PUBLIC_URL`              | public https address of this API, no trailing slash (JazzCash and Twilio call it)                                                                                           |
| `VIRUS_SCAN`                  | `clamav` (required in production). `CLAMAV_HOST`/`CLAMAV_PORT` point to the clamd container                                                                                 |
| `TWILIO_AUTH_TOKEN`           | optional; switches the phone assistant on. Needs `API_PUBLIC_URL`                                                                                                           |
| `AI_PROVIDER` + key           | `gemini` or `anthropic`; `mock` is refused in production                                                                                                                    |
| `COOKIE_SAME_SITE`            | `lax` if frontend and API share the same site; `none` only for different sites (needs HTTPS)                                                                                |

## 4. Run

```
docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build
curl http://127.0.0.1:5000/api/v1/health/ready
```

Put HTTPS in front (Caddy example): `api.yourdomain.com { reverse_proxy 127.0.0.1:5000 }`.

## 4. Connect and test the three real services (cannot be tested without your accounts)

**JazzCash** (ask JazzCash for a sandbox merchant account first)

1. Put the values in `.env`, `PAYMENT_PROVIDER=jazzcash`, `API_PUBLIC_URL=<your public https API>`.
2. Make a payment from the app: `POST /payments/orders` returns `checkoutForm {method, action, fields}`. The frontend must build a hidden HTML form with those fields and submit it (POST) to `action`.
3. Pay in the JazzCash sandbox. JazzCash sends the browser back to `API_PUBLIC_URL/api/v1/payments/return`; the API checks the signature and redirects to `CLIENT_URL/payments/result?status=paid|failed|pending|invalid&order=<id>`.
4. If the payment is always shown as `invalid`: the hash format differs. Try `JAZZCASH_HASH_FORMAT=pairs`. If it is `failed` although you paid: check `pp_ResponseCode` in the server log and fix `JAZZCASH_SUCCESS_CODES`.
5. Known gaps: if a customer closes the browser before returning, the order stays pending until it expires (no status-inquiry call yet). Refunds are done by hand in the JazzCash portal; the admin then approves the refund with `providerRefundId` (its reference).

**ClamAV**

1. `docker compose up -d clamav` (first start downloads virus signatures, a few minutes), set `VIRUS_SCAN=clamav`.
2. Test with the harmless EICAR test file (a text file with the standard EICAR string): uploading it must return 422 "blocked". Stop the clamav container: uploads must return 503 (fail closed).

**Twilio phone assistant (incoming calls only)**

1. Buy a Twilio number. Set `TWILIO_AUTH_TOKEN`, `API_PUBLIC_URL`, `TWILIO_VOICE_LANGUAGE`.
2. In the Twilio console, for the number: "A call comes in" = Webhook, POST, `API_PUBLIC_URL/api/v1/voice/twilio/incoming`; "Call status changes" = `.../voice/twilio/status`.
3. A customer must have the same phone number (`+92...`) saved on the account. Call from that number: press 1 to agree, describe the problem. The assistant prepares a draft only; the customer opens the app, picks an address and confirms (`POST /ai/voice/conversations/:id/confirm` with `addressId`).
4. Check that Twilio supports your language for speech recognition and voice (Urdu support must be confirmed in Twilio's current docs). The assistant does not call customers out (outgoing calls are not built).

## 5. First admin

Create the first super admin with `npm run admin:create` (see README), then change its password immediately.

## 6. Go-live checklist

- [ ] All secrets rotated (anything ever pasted in chat/screenshots/git is compromised).
- [ ] `npm test` fully green on a machine with MongoDB + Redis.
- [ ] `npm run audit:prod` shows no high vulnerabilities.
- [ ] HTTPS works; `CLIENT_URL` is exact https origin; cookies are `Secure`.
- [ ] Atlas: dedicated user, IP allowlist, backups on.
- [ ] Redis not reachable from the internet.
- [ ] Real SMTP tested (register → OTP email arrives).
- [ ] `/health/ready` is green; logs are collected.
- [ ] `DATA_ENCRYPTION_KEY` backed up somewhere safe (not in git).

## 7. Known limits (be honest with users/investors)

- JazzCash adapter written from public integration notes, **not verified against a real JazzCash account** (see section 4). Refunds are manual. No status-inquiry fallback.
- No SMS provider; phone OTP is not deliverable (email OTP only). Because phone numbers are unverified, the phone assistant never books and never reads out addresses.
- Real-time (Socket.IO) works on a **single instance** only; scaling to many servers needs the Redis adapter.
- ClamAV scanning is written and tested against a simulated scanner only. Images are also re-encoded, PDFs are stored after the scan.
- Phone assistant answers incoming calls only; no outgoing calls. AI image generation is not built; Gemini/Anthropic never tested with real keys by the developer's pipeline.
- User status "restricted" is not enforced; suspending a user does not auto-cancel their bookings.

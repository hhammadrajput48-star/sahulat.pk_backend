# API reference (generated)

> Generated from the real routes by `npm run docs:generate`. Do not edit by hand. The machine-readable version is `openapi.json`.

Base URL: `/api/v1` · 209 endpoints.

**Conventions:** login is by HttpOnly cookie · bodies are JSON (uploads are multipart) · money is integer paisa · lists take `?page=&limit=` and return `meta` · errors are `{ success:false, message, code, details? }` · unknown body fields are rejected (422) · bold = required field.

## addresses

| Method | Path | Who | Input |
|---|---|---|---|
| POST | `/addresses` | customer | label, recipientName, **line1**, line2, **area**, city, postalCode, location, isDefault |
| GET | `/addresses` | customer | ?page, ?limit |
| GET | `/addresses/{id}` | customer |   |
| PATCH | `/addresses/{id}` | customer | label, recipientName, line1, line2, area, city, postalCode, location, isDefault |
| POST | `/addresses/{id}/default` | customer |   |
| DELETE | `/addresses/{id}` | customer |   |

## admin/ai

| Method | Path | Who | Input |
|---|---|---|---|
| GET | `/admin/ai/usage` | admin: ai.monitor | ?days |

## admin/audit-logs

| Method | Path | Who | Input |
|---|---|---|---|
| GET | `/admin/audit-logs` | admin: audit.read | ?page, ?limit, ?actor, ?action, ?entityKind, ?entityId, ?outcome, ?from, ?to |
| GET | `/admin/audit-logs/{id}` | admin: audit.read |   |

## admin/bookings

| Method | Path | Who | Input |
|---|---|---|---|
| GET | `/admin/bookings` | admin: bookings.manage | ?page, ?limit, ?status, ?category |
| GET | `/admin/bookings/{id}` | admin: bookings.manage |   |

## admin/categories

| Method | Path | Who | Input |
|---|---|---|---|
| GET | `/admin/categories` | admin: content.manage | ?page, ?limit, ?includeInactive, ?category |
| POST | `/admin/categories` | admin: content.manage | **name**, slug, description, icon, parent, isActive, supportsEmergency, supportsProjects, sortOrder |
| PATCH | `/admin/categories/{id}` | admin: content.manage | name, slug, description, icon, parent, isActive, supportsEmergency, supportsProjects, sortOrder |

## admin/chats

| Method | Path | Who | Input |
|---|---|---|---|
| GET | `/admin/chats/{id}/messages` | admin: complaints.manage | ?before, ?limit |

## admin/complaints

| Method | Path | Who | Input |
|---|---|---|---|
| GET | `/admin/complaints` | admin: complaints.manage | ?page, ?limit, ?status, ?category, ?workerId, ?assignedToMe, ?overdue |
| GET | `/admin/complaints/{id}` | admin: complaints.manage |   |
| POST | `/admin/complaints/{id}/start` | admin: complaints.manage |   |
| PATCH | `/admin/complaints/{id}/notes` | admin: complaints.manage | **notes** |
| POST | `/admin/complaints/{id}/decision` | admin: complaints.manage | **outcome**, **reason**, actionTaken, policyReference, refundId |
| POST | `/admin/complaints/{id}/appeal-decision` | admin: complaints.manage | **status**, **reason** |

## admin/dashboard

| Method | Path | Who | Input |
|---|---|---|---|
| GET | `/admin/dashboard` | admin |   |

## admin/emergency

| Method | Path | Who | Input |
|---|---|---|---|
| GET | `/admin/emergency` | admin: bookings.manage | ?page, ?limit, ?status |
| GET | `/admin/emergency/{id}` | admin: bookings.manage |   |

## admin/finance

| Method | Path | Who | Input |
|---|---|---|---|
| GET | `/admin/finance/summary` | admin: finance.manage | ?from, ?to |
| GET | `/admin/finance/payments` | admin: finance.manage | ?page, ?limit, ?status |
| GET | `/admin/finance/wallets/{userId}` | admin: finance.manage |   |
| POST | `/admin/finance/wallets/{userId}/freeze` | admin: finance.manage | **reason** |
| POST | `/admin/finance/wallets/{userId}/unfreeze` | admin: finance.manage |   |
| POST | `/admin/finance/wallets/{userId}/adjust` | admin: super | **direction**, **amountPaisa**, **reason** |
| GET | `/admin/finance/commissions` | admin: finance.manage | ?page, ?limit, ?status, ?worker |
| GET | `/admin/finance/commission-rules` | admin: finance.manage | ?page, ?limit, ?category, ?active |
| POST | `/admin/finance/commission-rules` | admin: finance.manage | category, **rateBps**, effectiveFrom, note |
| POST | `/admin/finance/commission-rules/{id}/deactivate` | admin: finance.manage |   |

## admin/jobs

| Method | Path | Who | Input |
|---|---|---|---|
| GET | `/admin/jobs` | admin: super |   |

## admin/payouts

| Method | Path | Who | Input |
|---|---|---|---|
| GET | `/admin/payouts` | admin: finance.manage | ?page, ?limit, ?status, ?worker |
| GET | `/admin/payouts/{id}` | admin: finance.manage |   |
| GET | `/admin/payouts/{id}/destination` | admin: finance.manage |   |
| POST | `/admin/payouts/{id}/approve` | admin: finance.manage |   |
| POST | `/admin/payouts/{id}/reject` | admin: finance.manage | **reason** |
| POST | `/admin/payouts/{id}/fail` | admin: finance.manage | **reason** |
| POST | `/admin/payouts/{id}/mark-paid` | admin: finance.manage | **providerReference** |

## admin/projects

| Method | Path | Who | Input |
|---|---|---|---|
| GET | `/admin/projects` | admin: bookings.manage | ?page, ?limit, ?status |
| GET | `/admin/projects/{id}` | admin: bookings.manage |   |
| POST | `/admin/projects/{id}/disputes/{disputeId}/resolve` | admin: complaints.manage | **resolution**, **action** |

## admin/refunds

| Method | Path | Who | Input |
|---|---|---|---|
| GET | `/admin/refunds` | admin: finance.manage | ?page, ?limit, ?status |
| GET | `/admin/refunds/{id}` | admin: finance.manage |   |
| POST | `/admin/refunds/{id}/approve` | admin: finance.manage | note, platformAbsorbs, providerRefundId |
| POST | `/admin/refunds/{id}/reject` | admin: finance.manage | **note** |

## admin/reviews

| Method | Path | Who | Input |
|---|---|---|---|
| GET | `/admin/reviews` | admin: complaints.manage | ?page, ?limit, ?status, ?workerId |
| POST | `/admin/reviews/{id}/moderate` | admin: complaints.manage | **action**, **reason** |

## admin/services

| Method | Path | Who | Input |
|---|---|---|---|
| GET | `/admin/services` | admin: content.manage | ?page, ?limit, ?includeInactive, ?category |
| POST | `/admin/services` | admin: content.manage | **category**, **name**, slug, description, pricingType, basePricePaisa, unitLabel, estimatedDurationMinutes, tags, isActive |
| PATCH | `/admin/services/{id}` | admin: content.manage | category, name, slug, description, pricingType, basePricePaisa, unitLabel, estimatedDurationMinutes, tags, isActive |

## admin/users

| Method | Path | Who | Input |
|---|---|---|---|
| GET | `/admin/users` | admin: users.manage | ?page, ?limit, ?role, ?status, ?q |
| GET | `/admin/users/{id}` | admin: users.manage |   |
| POST | `/admin/users/{id}/suspend` | admin: users.manage | **reason** |
| POST | `/admin/users/{id}/reinstate` | admin: users.manage | **reason** |
| POST | `/admin/users/{id}/permissions` | admin: users.manage or super | **permissions**, **reason** |

## admin/worker-documents

| Method | Path | Who | Input |
|---|---|---|---|
| GET | `/admin/worker-documents` | admin: workers.verify | ?page, ?limit, ?status, ?type |
| GET | `/admin/worker-documents/{id}` | admin: workers.verify |   |
| POST | `/admin/worker-documents/{id}/decision` | admin: workers.verify | **decision**, reason |

## admin/worker-verification

| Method | Path | Who | Input |
|---|---|---|---|
| GET | `/admin/worker-verification` | admin: workers.verify | ?page, ?limit, ?level |
| GET | `/admin/worker-verification/{userId}` | admin: workers.verify |   |
| PATCH | `/admin/worker-verification/{userId}` | admin: workers.verify | level, identityVerified, skillsVerified, **reason** |

## ai

| Method | Path | Who | Input |
|---|---|---|---|
| POST | `/ai/designs` | customer | **eventType**, budgetPaisa, style, colors, notes, file(file) |
| GET | `/ai/designs` | customer | ?page, ?limit |
| GET | `/ai/designs/{id}` | customer |   |
| POST | `/ai/designs/{id}/select` | customer | **suggestionId** |
| POST | `/ai/designs/{id}/request-quote` | customer | **categoryId**, **addressId**, scheduledFor |
| POST | `/ai/photo-diagnosis` | customer | file(file) |
| POST | `/ai/voice/conversations` | customer | channel, **consent** |
| GET | `/ai/voice/conversations` | customer | ?page, ?limit |
| GET | `/ai/voice/conversations/{id}` | customer | ?transcript |
| POST | `/ai/voice/conversations/{id}/messages` | customer | **text** |
| POST | `/ai/voice/conversations/{id}/confirm` | customer | addressId |
| POST | `/ai/voice/conversations/{id}/cancel` | customer |   |
| DELETE | `/ai/voice/conversations/{id}/transcript` | customer |   |

## auth

| Method | Path | Who | Input |
|---|---|---|---|
| POST | `/auth/register` | public | **fullName**, email, phone, **password**, **role** |
| POST | `/auth/login` | public | **identifier**, **password** |
| POST | `/auth/refresh` | public |   |
| POST | `/auth/logout` | public |   |
| POST | `/auth/logout-all` | any logged-in user (own data only) |   |
| GET | `/auth/me` | any logged-in user (own data only) |   |
| POST | `/auth/change-password` | any logged-in user (own data only) | **currentPassword**, **newPassword** |
| POST | `/auth/verify-email/request` | any logged-in user (own data only) |   |
| POST | `/auth/verify-email/confirm` | any logged-in user (own data only) | **code** |
| POST | `/auth/verify-phone/request` | any logged-in user (own data only) |   |
| POST | `/auth/verify-phone/confirm` | any logged-in user (own data only) | **code** |
| POST | `/auth/password/forgot` | public | **identifier** |
| POST | `/auth/password/reset` | public | **identifier**, **code**, **newPassword** |

## bookings

| Method | Path | Who | Input |
|---|---|---|---|
| POST | `/bookings` | customer | **categoryId**, serviceId, **addressId**, **title**, **description**, scheduledFor, isFlexibleSchedule, budgetPaisa, requestedWorkerId |
| GET | `/bookings` | customer, worker | ?page, ?limit, ?status |
| GET | `/bookings/available` | worker | ?page, ?limit, ?category |
| GET | `/bookings/{id}` | customer, worker |   |
| POST | `/bookings/{id}/cancel` | customer | reason |
| POST | `/bookings/{id}/confirm` | customer |   |
| POST | `/bookings/{id}/dispute` | customer | **reason** |
| POST | `/bookings/{id}/withdraw` | worker | reason |
| POST | `/bookings/{id}/start` | worker |   |
| POST | `/bookings/{id}/progress` | worker | **note**, percent |
| POST | `/bookings/{id}/complete` | worker |   |
| POST | `/bookings/{id}/quotes` | worker | **amountPaisa**, lineItems, message, estimatedDurationMinutes, proposedStartAt, validUntil |
| GET | `/bookings/{id}/quotes` | customer | ?page, ?limit, ?sort |
| POST | `/bookings/{id}/attachments` | customer | file(file) |
| DELETE | `/bookings/{id}/attachments/{fileId}` | customer |   |
| POST | `/bookings/{id}/photos` | worker | **kind**, file(file) |

## categories

| Method | Path | Who | Input |
|---|---|---|---|
| GET | `/categories` | public |   |
| GET | `/categories/{id}` | public |   |

## chats

| Method | Path | Who | Input |
|---|---|---|---|
| GET | `/chats` | customer, worker | ?page, ?limit |
| POST | `/chats/booking/{bookingId}` | customer, worker |   |
| POST | `/chats/project/{projectId}` | customer, worker |   |
| GET | `/chats/{id}/messages` | customer, worker | ?before, ?limit |
| POST | `/chats/{id}/messages` | customer, worker | **body**, **clientMessageId** |
| POST | `/chats/{id}/read` | customer, worker |   |
| POST | `/chats/{id}/images` | customer, worker | file(file) |

## commissions

| Method | Path | Who | Input |
|---|---|---|---|
| GET | `/commissions` | worker | ?page, ?limit, ?status |

## complaints

| Method | Path | Who | Input |
|---|---|---|---|
| POST | `/complaints` | customer | **bookingId**, **category**, **description** |
| GET | `/complaints` | customer, worker | ?page, ?limit, ?status |
| GET | `/complaints/{id}` | customer, worker |   |
| POST | `/complaints/{id}/evidence` | customer, worker | file(file) |
| POST | `/complaints/{id}/respond` | worker | **message** |
| POST | `/complaints/{id}/appeal` | worker | **message** |

## emergency

| Method | Path | Who | Input |
|---|---|---|---|
| POST | `/emergency` | customer | **categoryId**, **addressId**, **description**, location |
| GET | `/emergency` | customer | ?page, ?limit, ?status |
| GET | `/emergency/offers` | worker |   |
| GET | `/emergency/{id}` | customer, worker |   |
| POST | `/emergency/{id}/cancel` | customer | reason |
| POST | `/emergency/{id}/accept` | worker | etaMinutes |
| POST | `/emergency/{id}/reject` | worker |   |
| POST | `/emergency/{id}/withdraw` | worker | reason |
| PATCH | `/emergency/{id}/eta` | worker | **etaMinutes** |

## files

| Method | Path | Who | Input |
|---|---|---|---|
| POST | `/files/sign` | any logged-in user (own data only) | **kind**, **parentId**, **fileId** |
| GET | `/files/{token}` | any logged-in user (own data only) |   |

## health

| Method | Path | Who | Input |
|---|---|---|---|
| GET | `/health` | public |   |
| GET | `/health/ready` | public |   |

## milestones

| Method | Path | Who | Input |
|---|---|---|---|
| POST | `/milestones` | customer | **projectId**, **title**, description, **amountPaisa**, **payeeId**, dueDate |
| GET | `/milestones` | customer, worker | ?page, ?limit, ?projectId, ?status |
| GET | `/milestones/{id}` | customer, worker |   |
| PATCH | `/milestones/{id}` | customer | title, description, amountPaisa, payeeId, dueDate |
| POST | `/milestones/{id}/approve` | customer |   |
| POST | `/milestones/{id}/reject` | customer | **reason** |
| POST | `/milestones/{id}/start` | worker |   |
| POST | `/milestones/{id}/submit` | worker | note |

## notifications

| Method | Path | Who | Input |
|---|---|---|---|
| GET | `/notifications` | any logged-in user (own data only) | ?page, ?limit, ?unread |
| GET | `/notifications/unread-count` | any logged-in user (own data only) |   |
| POST | `/notifications/read-all` | any logged-in user (own data only) |   |
| POST | `/notifications/{id}/read` | any logged-in user (own data only) |   |

## payments

| Method | Path | Who | Input |
|---|---|---|---|
| POST | `/payments/webhook` | public |   |
| POST | `/payments/return` | public |   |
| POST | `/payments/orders` | customer | bookingId, milestoneId |
| GET | `/payments/orders` | customer | ?page, ?limit, ?status |
| GET | `/payments/orders/{id}` | customer |   |
| POST | `/payments/orders/{id}/sandbox-complete` | customer | outcome |
| POST | `/payments/refunds` | customer | **orderId**, amountPaisa, **reason**, details |
| GET | `/payments/refunds` | customer | ?page, ?limit, ?status |

## payouts

| Method | Path | Who | Input |
|---|---|---|---|
| POST | `/payouts` | worker | **amountPaisa**, **destination** |
| GET | `/payouts` | worker | ?page, ?limit, ?status |
| POST | `/payouts/{id}/cancel` | worker |   |

## project-tasks

| Method | Path | Who | Input |
|---|---|---|---|
| POST | `/project-tasks` | customer, worker | **projectId**, **title**, description, assignedTo, priority, deadline, weight |
| GET | `/project-tasks` | customer, worker | ?page, ?limit, ?projectId, ?status, ?assignedTo |
| GET | `/project-tasks/{id}` | customer, worker |   |
| PATCH | `/project-tasks/{id}` | customer, worker | title, description, assignedTo, priority, deadline, weight, status |

## projects

| Method | Path | Who | Input |
|---|---|---|---|
| POST | `/projects` | customer | **title**, **description**, **type**, **addressId**, budgetPaisa, startDate, targetEndDate |
| GET | `/projects` | customer, worker | ?page, ?limit, ?status |
| GET | `/projects/{id}` | customer, worker |   |
| PATCH | `/projects/{id}` | customer | title, description, budgetPaisa, startDate, targetEndDate |
| POST | `/projects/{id}/publish` | customer |   |
| POST | `/projects/{id}/start` | customer |   |
| POST | `/projects/{id}/hold` | customer | **reason** |
| POST | `/projects/{id}/resume` | customer |   |
| POST | `/projects/{id}/cancel` | customer | **reason** |
| POST | `/projects/{id}/complete` | customer |   |
| POST | `/projects/{id}/dispute` | customer, worker | **reason** |
| POST | `/projects/{id}/participants` | customer | **workerId**, categoryId |
| DELETE | `/projects/{id}/participants/{userId}` | customer |   |
| GET | `/projects/{id}/files` | customer, worker | ?page, ?limit, ?kind |
| POST | `/projects/{id}/files` | customer, worker | **kind**, taskId, milestoneId, customerOnly, file(file) |
| DELETE | `/projects/{id}/files/{fileId}` | customer, worker |   |

## quotes

| Method | Path | Who | Input |
|---|---|---|---|
| GET | `/quotes` | worker | ?page, ?limit, ?status |
| PATCH | `/quotes/{id}` | worker | amountPaisa, lineItems, message, estimatedDurationMinutes, proposedStartAt, validUntil |
| POST | `/quotes/{id}/withdraw` | worker |   |
| POST | `/quotes/{id}/accept` | customer |   |
| POST | `/quotes/{id}/reject` | customer |   |

## reviews

| Method | Path | Who | Input |
|---|---|---|---|
| POST | `/reviews` | customer | **bookingId**, **rating**, comment |
| GET | `/reviews/mine` | customer | ?page, ?limit |
| GET | `/reviews/received` | worker | ?page, ?limit |
| GET | `/reviews/worker/{workerId}` | customer, worker | ?page, ?limit |
| POST | `/reviews/{id}/reply` | worker | **message** |
| POST | `/reviews/{id}/flag` | worker | **reason** |

## services

| Method | Path | Who | Input |
|---|---|---|---|
| GET | `/services` | public | ?page, ?limit, ?category, ?q |
| GET | `/services/{id}` | public |   |

## users

| Method | Path | Who | Input |
|---|---|---|---|
| GET | `/users/me` | any logged-in user (own data only) |   |
| PATCH | `/users/me` | any logged-in user (own data only) | fullName |

## voice

| Method | Path | Who | Input |
|---|---|---|---|
| POST | `/voice/twilio/incoming` | public |   |
| POST | `/voice/twilio/consent` | public |   |
| POST | `/voice/twilio/turn` | public |   |
| POST | `/voice/twilio/status` | public |   |

## wallet

| Method | Path | Who | Input |
|---|---|---|---|
| GET | `/wallet` | worker |   |
| GET | `/wallet/transactions` | worker | ?page, ?limit, ?type |

## workers

| Method | Path | Who | Input |
|---|---|---|---|
| GET | `/workers/me` | worker |   |
| PATCH | `/workers/me` | worker | headline, bio, categories, skills, experienceYears, serviceAreas, serviceRadiusKm, acceptsEmergency, hourlyRatePaisa |
| PATCH | `/workers/me/location` | worker | **longitude**, **latitude** |
| PATCH | `/workers/me/availability` | worker | **availability** |
| POST | `/workers/me/documents` | worker | **type**, file(file) |
| GET | `/workers/me/documents` | worker |   |
| DELETE | `/workers/me/documents/{id}` | worker |   |
| GET | `/workers` | any logged-in user (own data only) | ?page, ?limit, ?category, ?area, ?minRating, ?verifiedOnly, ?availability |
| GET | `/workers/{id}` | any logged-in user (own data only) |   |


# Payment & Subscription Management Backend

Production-ready REST API backend for user authentication, OTP verification, subscription lifecycle management (`FREE`, `PRO`, `PRO_PLUS`), and Razorpay recurring billing (INR).

---

## Tech Stack

- **Runtime & Framework**: Node.js (v20+ / v22+), Express.js
- **Database & ORM**: PostgreSQL (v15+), Prisma ORM (`$transaction`, `SELECT ... FOR UPDATE`, `pg_try_advisory_lock`)
- **Payment Gateway**: Razorpay (`razorpay` Node SDK)
- **Auth & Security**: `bcrypt` (cost 12), `jsonwebtoken` (Access + rotating Refresh tokens), HMAC-SHA256 OTPs & webhooks, `helmet`, `cors`, `express-rate-limit`, Zod
- **Email & Scheduling**: Nodemailer (Gmail SMTP), `node-cron`
- **Logging & Docs**: Pino (structured JSON + redaction), Swagger / OpenAPI 3.0 (`/api-docs`)
- **Testing**: Jest, Supertest

---

## Request & Lifecycle Pipeline

```text
Client / Razorpay
   │
   ▼
[1] Express Middleware Pipeline
    ├── Helmet + CORS + X-Correlation-Id + Pino HTTP Logger
    ├── /api/v1/webhooks/razorpay ──► Raw Buffer Capture (before express.json)
    └── /api/v1/* ──► express.json (100kb) + Rate Limiter + JWT Auth + Idempotency-Key + Zod Validation
   │
   ▼
[2] Controllers (Thin HTTP Transport)
   │
   ▼
[3] Domain Services
    ├── AuthService & OtpService (Register, OTP Verify -> Atomic Free Plan, JWT Rotation & Reuse Detection, Password Reset)
    ├── PlanService (Centralized DB-backed SKUs in integer paise)
    ├── PaymentService (Create Subscription, Timing-Safe Verify + Server-to-Server Razorpay Fetch)
    ├── WebhookService (Raw-Body HMAC + Two-Layer Idempotency + Monotonic State Guard)
    └── SubscriptionLifecycleService (Row-Locked State Transitions, Pro->Pro Plus Suspension/Resumption, Scheduled Downgrades, 72h Grace Period)
   │
   ▼
[4] Integrations & Persistence
    ├── RazorpayAdapter (Isolated SDK calls: create, fetch, pause, resume, update, cancel)
    └── Prisma Repositories ──► PostgreSQL (ACID $transaction + FOR UPDATE)
   │
   ▲
[5] Background Jobs (node-cron + pg_try_advisory_lock)
    └── subscriptionExpiryJob (5m) | gracePeriodExpiryJob (10m) | pendingAuthExpiryJob (1h) | razorpaySyncJob (30m) | authCleanupJob (daily)
```

---

## Directory Structure

```text
├── prisma/
│   ├── schema.prisma          # Normalized PostgreSQL schema (UUIDs, paise, UTC TIMESTAMPTZ)
│   └── seed.js                # Idempotent plan catalog seeder (5 SKUs)
├── src/
│   ├── config/                # env.js (Zod), database.js, logger.js, mailer.js, razorpay.js, swagger.js
│   ├── integrations/razorpay/ # razorpay.adapter.js, razorpay.crypto.js
│   ├── middleware/            # auth, correlation, errorHandler, idempotency, rateLimit, rawBody, validate
│   ├── modules/
│   │   ├── auth/              # Register, OTP verify/resend, login, refresh rotation, logout, password reset
│   │   ├── users/             # GET /api/v1/users/me (with read-time reconciliation)
│   │   ├── plans/             # GET /api/v1/plans, GET /api/v1/plans/:planId
│   │   ├── subscriptions/     # Current snapshot, history, upgrade, downgrade, lifecycle engine
│   │   ├── payments/          # Create subscription, verify payment, payment history
│   │   └── webhooks/          # Signed Razorpay webhook ingestion
│   ├── jobs/                  # Advisory-locked node-cron workers
│   ├── utils/                 # errors.js, response.js, crypto.js
│   ├── app.js                 # Express app & middleware wiring
│   └── server.js              # Bootstrap, cron startup, graceful SIGTERM/SIGINT shutdown
├── tests/unit/                # Jest & Supertest unit/middleware suites
├── .env.example
└── package.json
```

---

## API Endpoints (`/api/v1`)

| Module | Method & Path | Auth | Purpose |
| :--- | :--- | :--- | :--- |
| **Ops** | `GET /health`, `GET /ready` | Public | Liveness & PostgreSQL readiness checks |
| **Docs** | `GET /api-docs` | Public | Swagger / OpenAPI 3.0 UI |
| **Auth** | `POST /auth/register` | Public | Register user & send 6-digit OTP |
| **Auth** | `POST /auth/verify-otp` | Public | Verify OTP, activate `FREE` plan, issue JWTs |
| **Auth** | `POST /auth/resend-otp` | Public | Resend OTP (60s cooldown, 5/hr cap) |
| **Auth** | `POST /auth/login` | Public | Authenticate & issue Access + Refresh tokens |
| **Auth** | `POST /auth/refresh-token` | Public | Rotate refresh token (with family reuse revocation) |
| **Auth** | `POST /auth/logout` | Bearer | Revoke current or all refresh tokens |
| **Auth** | `POST /auth/forgot-password` | Public | Request password reset OTP |
| **Auth** | `POST /auth/verify-reset-otp` | Public | Verify reset OTP & issue short-lived `resetToken` |
| **Auth** | `POST /auth/reset-password` | Public | Reset password & revoke all active sessions |
| **Users** | `GET /users/me` | Bearer | User profile + active plan badge |
| **Plans** | `GET /plans`, `GET /plans/:planId` | Public | List/inspect active plans (`FREE`, `PRO`, `PRO_PLUS`) |
| **Subscriptions** | `GET /subscriptions/current` | Bearer | Effective, suspended, and scheduled subscriptions |
| **Subscriptions** | `GET /subscriptions/history` | Bearer | Paginated subscription lifecycle audit trail |
| **Subscriptions** | `POST /subscriptions/upgrade` | Bearer | Upgrade tier (`Pro -> Pro Plus` preserves remaining Pro seconds) |
| **Subscriptions** | `POST /subscriptions/downgrade` | Bearer | Schedule downgrade at `currentPeriodEnd` |
| **Payments** | `POST /payments/create-subscription` | Bearer | Initiate Razorpay subscription (`Idempotency-Key` required) |
| **Payments** | `POST /payments/verify` | Bearer | HMAC + server-to-server Razorpay capture verification |
| **Payments** | `GET /payments/history`, `GET /payments/:paymentId` | Bearer | User-scoped payment & transaction history |
| **Webhooks** | `POST /webhooks/razorpay` | HMAC | Raw-body verified, two-layer idempotent Razorpay events |

---

## Subscription & Security Rules Implemented

- **Monetary & Time Precision**: All amounts stored as integer paise (`amountPaise`); all timestamps in UTC (`TIMESTAMPTZ`).
- **Cryptographic Verification**:
  - Subscription payment: `HMAC-SHA256(razorpay_payment_id + "|" + db_razorpay_subscription_id, RAZORPAY_KEY_SECRET)`
  - Webhook: `HMAC-SHA256(rawBody, RAZORPAY_WEBHOOK_SECRET)` verified via `crypto.timingSafeEqual`
- **Two-Layer Webhook Idempotency**: Unique `razorpayEventId` + unique semantic `idempotencyKey` (deduplicates manual Razorpay retries with new event IDs).
- **Pro → Pro Plus Upgrade**: Immediately activates `PRO_PLUS`, transitions `PRO` to `SUSPENDED` with exact `remainingSeconds`, pauses Razorpay `PRO` mandate, and auto-resumes `PRO` on `PRO_PLUS` expiry.
- **3-Day Grace Period**: First renewal failure transitions to `GRACE_PERIOD` (`+72h`); subsequent retries do not extend `gracePeriodEndsAt`; recovery within 72h restores `ACTIVE`.
- **Dual-Layer Expiry**: `reconcileUserSubscription(userId)` runs in both `node-cron` jobs (advisory-locked) and read-time endpoints (`GET /users/me`, `GET /subscriptions/current`).

---

## Local Setup & Commands

1. **Configure Environment**:
   ```bash
   cp .env.example .env
   # Fill in DATABASE_URL, JWT/OTP secrets, Gmail SMTP credentials, and Razorpay Test Mode keys
   ```
2. **Install, Migrate & Seed**:
   ```bash
   npm install
   npx prisma generate
   npx prisma migrate dev --name init
   npm run prisma:seed
   ```
3. **Run Server & Tests**:
   ```bash
   npm run dev     # Starts server on PORT (default 5000)
   npm test        # Runs Jest + Supertest unit/middleware suites
   ```

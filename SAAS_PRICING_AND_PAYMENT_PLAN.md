# SquadPipe SaaS Pricing, Trial Limits & Payment Gateway Plan

> **Status:** Architecture & Execution Plan (no application code changes yet)  
> **Target Market:** US IT & Contract Staffing Agencies (USD pricing)  
> **Core Principle:** No permanent free plan. Clear limit enforcement that prompts users to upgrade (`Upgrade Required` UX) rather than silently failing or deleting active customer data prematurely.

---

## 1. Finalized US SaaS Plans & Feature Matrix

All prices are in **USD**. There is **no permanent free plan** — new organizations start on a **14-Day Starter Trial** (no card required).

### 1.1 Tier Summary

| Plan (`code`) | Billing Price | Users / Extra Seats | Database & Storage Caps | SquadAI Credits | Key Positioning |
| --- | --- | --- | --- | --- | --- |
| **14-Day Starter Trial** (`free`) | **$0** (14 days, no card) | **2 users** | **50 candidates**, **50 resumes / 100 MB**, **5 open jobs**, **1 public intake link** | **100 credits (one-time only, never resets)** | Hands-on evaluation; work email required, one trial per company domain |
| **Starter** (`starter`) | **$199/mo** or **$165/mo** annual (**$1,980/yr**) | **5 included**; extra users **$35/mo** each up to **8 max** | **5,000 candidates**, **5,000 resumes / 10 GB**, **Unlimited open jobs** | **2,000 credits / mo** (resets 1st UTC) | Solo & boutique US staffing desks |
| **Growth** *(Recommended)* (`growth`) | **$399/mo** or **$330/mo** annual (**$3,960/yr**) | **15 included**; extra users **$35/mo** each up to **20 max** | **25,000 candidates**, **25,000 resumes / 50 GB**, **Unlimited open jobs** | **6,000 credits / mo** (resets 1st UTC) | Scaling multi-desk US agencies |
| **Enterprise** (`enterprise`) | **$699/mo** or **$580/mo** annual (**$6,960/yr**) | **30 included**; extra users **$35/mo** each up to **50 max** | **100,000 candidates**, **100,000 resumes / 200 GB**, **Unlimited open jobs** | **15,000 credits / mo** (resets 1st UTC) | Multi-office & high-volume staffing firms (self-serve) |
| **Custom** (`custom`) | **Tailored Quote** *(Manual)* | **51+ users** (custom) | **Custom / Unlimited** | **Custom / Unlimited** | Bespoke enterprise SLA, retention, optional BYO AI Key |

### 1.2 Detailed Plan Capabilities & Gates

#### A. 14-Day Starter Trial (`free` — Internal Code Preserved for DB Compatibility)
- **Eligibility:** One trial per company, **work email required** (block free webmail domains like `gmail.com`, `yahoo.com`, `outlook.com`, `hotmail.com`, etc., with an admin-only allowlist override if needed).
- **Duration & Post-Expiry Lifecycle:**
  - **Days 1–14:** Active trial within caps below.
  - **Days 15–29 (15 days after expiry):** **Read-only mode** — workspace data remains viewable, but creating/updating records, inviting users, uploading CVs, running AI actions, and buying top-ups are blocked with an immediate **"Trial ended — Upgrade to Starter to restore editing"** prompt.
  - **Day 30+ (after notice):** Warning emails sent prior (e.g., Day 11, Day 14, Day 26); scheduled workspace cleanup/deletion runs only after grace period & notice.
- **Included:**
  - Core pipeline: Clients, Vendors, Requirements, Candidates, Submissions, Placements
  - Manual candidate creation & single resume upload (up to 50 candidates / 50 CVs / 100 MB)
  - 5 open job requirements
  - 1 public candidate intake link
  - 100 one-time SquadAI credits (AI resume parsing, AI matching/ranking, pitch drafting)
- **Locked / Excluded (clicking triggers Upgrade Prompt → Starter):**
  - Bulk resume upload queue
  - CSV candidate import
  - Action Center AI Agent (`agent_prep`)
  - Automation & SLA alert rules
  - Custom application intake forms & custom fields
  - Rate masking / role-based rate clearance controls
  - Full workspace / DSAR database exports (`compliance`)
  - AI credit top-up packs (only available on active paid plans)

#### B. Starter — **$199/month** (`$165/month` billed annually = `$1,980/year`)
- **Seats:** **5 users included**; extra seats **$35/month** each, up to **8 total users** (adding user #9 prompts upgrade to Growth).
- **Capacity:** **5,000 candidates**, **5,000 resumes / 10 GB (`10,240 MB`) storage**, **Unlimited open jobs**.
- **AI Credits:** **2,000 SquadAI credits / month** (resets on the 1st of each month UTC).
- **Included Features:**
  - Everything in Trial + C2C/W2 **rate masking & margin tracking**
  - **Bulk resume upload** & **CSV candidate import**
  - **Action Center AI Agent** + Email-to-Job AI, Resume Parsing, Match & Rank, Pitch Drafting
  - Unlimited standard public job intake links
  - Up to **3 automation / SLA alert rules**
  - Up to **5 custom fields**
  - **30-day security audit log**
  - Eligible to buy **AI Credit Top-Ups**
- **Locked / Prompts Growth Upgrade:**
  - >8 seats, >5,000 candidates/CVs, >10 GB storage
  - >3 automation/SLA rules or >5 custom fields
  - Custom candidate intake form builder
  - Role-based rate clearance policies
  - Full audit history & GDPR/compliance exports

#### C. Growth *(Recommended)* — **$399/month** (`$330/month` billed annually = `$3,960/year`)
- **Seats:** **15 users included**; extra seats **$35/month** each, up to **20 total users** (adding user #21 prompts upgrade to Enterprise).
- **Capacity:** **25,000 candidates**, **25,000 resumes / 50 GB (`51,200 MB`) storage**, **Unlimited open jobs**.
- **AI Credits:** **6,000 SquadAI credits / month** (resets on the 1st of each month UTC).
- **Included Features (Everything in Starter, plus):**
  - **Unlimited automation & SLA rules**
  - **Unlimited custom fields**
  - **Custom candidate intake form builder** (`application-forms`)
  - **Role-based rate clearance**
  - **Full security audit history & compliance/GDPR exports**
  - Priority support & data migration assistance
  - Eligible to buy **AI Credit Top-Ups**
- **Locked:** BYO AI Key (Custom only).

#### D. Enterprise — **$699/month** (`$580/month` billed annually = `$6,960/year`) *(Self-Serve)*
- **Seats:** **30 users included**; extra seats **$35/month** each, up to **50 total users** (adding user #51 prompts Custom Plan quote).
- **Capacity:** **100,000 candidates**, **100,000 resumes / 200 GB (`204,800 MB`) storage**, **Unlimited open jobs**.
- **AI Credits:** **15,000 SquadAI credits / month** (resets on the 1st of each month UTC).
- **Included Features:** Everything in Growth, eligible for **AI Credit Top-Ups**. BYO AI Key stays Custom-only.

#### E. Custom — **Tailored Quote** *(Manually Activated via Sales / `setTenantPlan.ts`)*
- **Seats & Scale:** **51+ users** or bespoke databases (>100k profiles / >200 GB storage).
- **Included Features (Everything in Enterprise, plus):**
  - Custom user limit, storage cap, and monthly SquadAI credit pool (or unlimited)
  - Optional **Bring-Your-Own AI Key (BYO Key)** (`allowByoKey: true`)
  - Custom data retention schedule, dedicated SLA & white-glove onboarding

### 1.3 Non-Expiring AI Credit Top-Ups (Paid Plans Only)
| Pack Code | Credits Added | Price (USD) | Effective Rate | Behavior |
| --- | --- | --- | --- | --- |
| `credits_1000` | **1,000 SquadAI credits** | **$59** | `$0.059 / credit` | Non-expiring wallet; used automatically only when monthly plan credits hit `0` |
| `credits_5000` | **5,000 SquadAI credits** | **$249** | `$0.0498 / credit` | Non-expiring wallet; used automatically only when monthly plan credits hit `0` |

> **Upgrade Anchor Note:** Starter (`$199`) + 5k Top-Up (`$249`) = `$448`, making upgrading to Growth (`$399/mo` with 6k monthly credits + 15 seats + 25k profiles) `$49` cheaper and higher value.

---

## 2. Payment Gateway Decision: Paddle Billing vs. Dodo Payments

Both **Paddle Billing** and **Dodo Payments** act as **Merchant of Record (MoR)** — meaning they collect US sales tax / global VAT, handle invoices, and handle card/compliance risk so you don't manage 45+ US state tax registrations.

### Side-by-Side Fit for SquadPipe

| Criteria | Paddle Billing | Dodo Payments |
| --- | --- | --- |
| **US B2B Buyer Trust** | High — mature enterprise SaaS checkout, Apple/Google Pay, PayPal, ACH/Wire for larger invoices | Good — modern clean checkout, cards & global methods; newer brand for conservative US staffing CFOs |
| **Indian / Global Founder Onboarding** | Strict SaaS underwriting/review before Live approval (needs clear website, Terms, Privacy, Refund policy, pricing page) | Typically faster onboarding & responsive startup support for SaaS outside the US |
| **Extra Seat (`$35/mo`) Support** | Native multi-item transactions (`starter` qty 1 + `extra_seat` qty `N`) and `PATCH /subscriptions/{id}` proration | Supports subscription add-ons / quantity updates (`POST /checkouts`, subscription item changes) |
| **One-Time Top-Ups (`$59` / `$249`)** | Same `POST /transactions` endpoint with non-recurring `price_id` | Same `POST /checkouts` endpoint with one-time `product_id` |
| **API & Webhook Spec** | REST (`POST /transactions`, `POST /customers/{id}/portal-sessions`), `Paddle-Signature` (`ts=...;h1=...` HMAC-SHA256) | REST (`POST /checkouts`, `POST /customers/{id}/customer-portal/session`), Standard Webhooks (`webhook-id`, `webhook-timestamp`, `webhook-signature`, `whsec_`) |
| **Sandbox vs Live Isolation** | `https://sandbox-api.paddle.com` vs `https://api.paddle.com` | `https://test.dodopayments.com` vs `https://live.dodopayments.com` |

### Recommendation
1. **Build a Provider-Agnostic Gateway Layer (`PaymentGatewayAdapter`) supporting BOTH Paddle and Dodo Payments**, controlled via `.env`.
2. **Use Dodo Payments or Paddle based on onboarding speed & US enterprise invoice need:**
   - Launch fast with **Dodo Payments** if you want quick global founder verification, OR use **Paddle Billing** as primary if you want ACH/PayPal/mature US B2B buyer familiarity.
   - Because both adapters share the exact same checkout, portal, and idempotent webhook fulfillment pipeline in SquadPipe, switching providers later requires changing **1 `.env` line** and **Price/Product IDs** — zero application rewrite.

---

## 3. Environment Configuration & Sandbox / Production Switching

Use two clean `.env` switches in root `.env`, `backend/.env`, and `docker-compose.yml`:

- **`PAYMENT_PROVIDER`**: `none` | `paddle` | `dodopayments`
- **`PAYMENT_ENVIRONMENT`**: `sandbox` | `production` *(defaults safely to `sandbox` if omitted so dev/staging never accidentally bills real cards)*

### How `PAYMENT_ENVIRONMENT` Switches Everything Automatically

| Setting | When `PAYMENT_ENVIRONMENT=sandbox` | When `PAYMENT_ENVIRONMENT=production` |
| --- | --- | --- |
| **Paddle Base URL** | `https://sandbox-api.paddle.com` | `https://api.paddle.com` |
| **Paddle Credentials** | `PADDLE_SANDBOX_API_KEY`, `PADDLE_SANDBOX_WEBHOOK_SECRET`, `PADDLE_SANDBOX_CLIENT_TOKEN` | `PADDLE_PRODUCTION_API_KEY`, `PADDLE_PRODUCTION_WEBHOOK_SECRET`, `PADDLE_PRODUCTION_CLIENT_TOKEN` |
| **Paddle Catalog Price IDs** | `PADDLE_SANDBOX_PRICE_STARTER_MONTHLY`, `_ANNUAL`, `_GROWTH_MONTHLY`, `_ANNUAL`, `_ENTERPRISE_MONTHLY`, `_ANNUAL`, `_EXTRA_SEAT_MONTHLY`, `_EXTRA_SEAT_ANNUAL`, `_CREDITS_1000`, `_CREDITS_5000` | `PADDLE_PRODUCTION_PRICE_STARTER_MONTHLY`, `_ANNUAL`, `_GROWTH_MONTHLY`, `_ANNUAL`, `_ENTERPRISE_MONTHLY`, `_ANNUAL`, `_EXTRA_SEAT_MONTHLY`, `_EXTRA_SEAT_ANNUAL`, `_CREDITS_1000`, `_CREDITS_5000` |
| **Dodo Base URL** | `https://test.dodopayments.com` | `https://live.dodopayments.com` |
| **Dodo Credentials** | `DODO_SANDBOX_API_KEY`, `DODO_SANDBOX_WEBHOOK_SECRET` | `DODO_PRODUCTION_API_KEY`, `DODO_PRODUCTION_WEBHOOK_SECRET` |
| **Dodo Catalog Product IDs** | `DODO_SANDBOX_PRODUCT_STARTER_MONTHLY`, `_ANNUAL`, `_GROWTH_MONTHLY`, `_ANNUAL`, `_ENTERPRISE_MONTHLY`, `_ANNUAL`, `_EXTRA_SEAT_MONTHLY`, `_EXTRA_SEAT_ANNUAL`, `_CREDITS_1000`, `_CREDITS_5000` | `DODO_PRODUCTION_PRODUCT_STARTER_MONTHLY`, `_ANNUAL`, `_GROWTH_MONTHLY`, `_ANNUAL`, `_ENTERPRISE_MONTHLY`, `_ANNUAL`, `_EXTRA_SEAT_MONTHLY`, `_EXTRA_SEAT_ANNUAL`, `_CREDITS_1000`, `_CREDITS_5000` |
| **Frontend UI Indicator** | Shows a subtle **`Sandbox Billing Mode`** badge in Settings/Usage billing panel | Clean production checkout (no sandbox badge) |

> **Implementation Safety:** `resolvePaymentConfig(env)` will throw/fail-closed on checkout creation if `PAYMENT_PROVIDER !== 'none'` and the active `PAYMENT_ENVIRONMENT`'s API key or requested catalog ID is missing. `errorSanitizer.ts` will redact any `PADDLE_*` / `DODO_*` key/secret names before responses reach the browser.

---

## 4. Database Schema Additions (`backend/prisma/schema.prisma` + Migration `0014`)

All schema changes are strictly **additive** (`ALTER TABLE ... ADD COLUMN IF NOT EXISTS` / `CREATE TABLE IF NOT EXISTS`) so production RDS upgrades safely without downtime or data loss.

### 4.1 `SubscriptionPlan` Additions
- Pricing & seats:
  - `priceMonthlyCents Int @default(0)` (`0`, `19900`, `39900`)
  - `priceAnnualCents Int @default(0)` (`0`, `198000`, `396000`)
  - `includedUsers Int?` (`2`, `5`, `15`, `null`)
  - `maxUsers Int?` *(hard cap incl. extra paid seats: `2`, `8`, `20`, `null`)*
  - `extraUserMonthlyCents Int @default(0)` (`3500` for Starter/Growth)
- Resource & feature limits:
  - `maxCandidates Int?` (`50`, `5000`, `25000`, `null`)
  - `maxCvFiles Int?` (`50`, `5000`, `25000`, `null`)
  - `maxStorageMb Int?` (`100`, `10240`, `51200`, `null`)
  - `maxActiveRequirements Int?` (`5`, `null`, `null`, `null`)
  - `maxPublicIntakeLinks Int?` (`1`, `null`, `null`, `null`)
  - `maxAutomationRules Int?` (`0`, `3`, `null`, `null`)
  - `maxCustomFields Int?` (`0`, `5`, `null`, `null`)
  - `auditLogRetentionDays Int?` (`0`, `30`, `null`, `null`)
  - `aiCreditsOneTime Boolean @default(false)` (`true` for Trial, `false` for paid plans)
  - Feature flags: `bulkUploadEnabled`, `csvImportEnabled`, `customFormsEnabled`, `rateMaskingEnabled`, `roleBasedRateClearance`, `complianceExportsEnabled`, `topUpsEnabled`

### 4.2 `TenantSubscription` Additions
- Custom enterprise overrides:
  - `customMaxUsers Int?`, `customMaxCandidates Int?`, `customMaxStorageMb Int?`, `customAllowByoKey Boolean?`, `customActionCenterAgent Boolean?`, `customComplianceExports Boolean?`
- Trial & company uniqueness:
  - `companyDomain String?` *(work domain extracted at signup — prevents duplicate trials per company)*
  - `trialStartedAt DateTime?`
  - `trialEndsAt DateTime?` *(14 days from signup)*
  - `trialReadOnlyEndsAt DateTime?` *(15 days after `trialEndsAt`, i.e., Day 29)*
  - `trialWarningStage Int @default(0)` *(tracks reminder emails sent: expiring soon / read-only / final deletion notice)*
- Gateway billing tracking:
  - `purchasedExtraSeats Int @default(0)`
  - `billingProvider String?` (`'paddle' | 'dodopayments'`)
  - `billingEnvironment String?` (`'sandbox' | 'production'`)
  - `billingCustomerId String?` *(indexed)*
  - `billingSubscriptionId String?` *(indexed)*
  - `billingStatus String?` (`'trialing' | 'active' | 'past_due' | 'canceled' | 'read_only'`)
  - `billingInterval String?` (`'monthly' | 'annual'`)
  - `billingCurrentPeriodEnd DateTime?`
  - `billingCancelAtPeriodEnd Boolean @default(false)`

### 4.3 `PaymentWebhookEvent` (New Idempotency Table)
- Fields: `id`, `provider`, `eventId`, `eventType`, `tenantId?`, `payloadHash?`, `processedAt`
- `@@unique([provider, eventId])` guarantees duplicate/retried webhooks never double-add AI credits or replay stale downgrades.

### 4.4 Backfill Strategy for Existing Production Workspaces
- When migration `0014` runs, update `SubscriptionPlan` definitions safely and set **legacy active tenants** currently on `free` (or `custom`) without accidentally locking them out unannounced — e.g., seed `trialStartedAt` / `trialEndsAt` cleanly from migration or grandfather existing paid/custom workspaces like `tenant_mwv9x9nl_4e4de916` (Growth/Custom).

---

## 5. Limit Enforcement & "Ask for Upgrade" Matrix

Whenever a workspace crosses a plan limit or hits a locked feature, the backend throws a structured error (`statusCode: 403` or `402` + `code: 'PLAN_LIMIT_REACHED' | 'PLAN_FEATURE_LOCKED' | 'TRIAL_READ_ONLY'`, plus `{ limitType, current, limit, requiredPlan }`). Frontend handlers intercept these responses cleanly and open an **Upgrade Required Modal / Banner** linking directly to the upgrade flow.

| Guarded Limit / Feature | Backend Enforcement Point | Frontend UX & Upgrade Prompt |
| --- | --- | --- |
| **Work Email & 1 Trial / Company** | `backend/src/controllers/auth.controller.ts` (signup validation checks consumer email list + existing `TenantSubscription.companyDomain`) | Clear inline signup message: *"Work email required for 14-day trial"* or *"A workspace trial already exists for this company domain."* |
| **Trial Expired → 15-Day Read-Only** | Auth/mutation middleware for `POST`/`PUT`/`PATCH`/`DELETE` (exempting `/auth/*` and `/settings/*`, `/billing/*`) | Persistent top banner + modal on write attempts: *"Your 14-day trial ended — workspace is in read-only mode for X days. Upgrade to Starter ($199/mo)."* |
| **Team Seats (`User` + Extra `$35/mo` Seats)** | `backend/src/services/user.service.ts` (`inviteUser`, `inviteUsersBatch`) & `auth.controller.ts` | Checks active + invited users against `includedUsers + purchasedExtraSeats` (or prompts adding `$35/mo` extra seat up to max 8 / 20, then Growth / Custom). |
| **Candidates (`Candidate` count)** | `backend/src/routes/index.ts` → `/candidates` (`POST`), `/candidates/csv-import`, `/intake/:slug` | Shows `"Candidate limit reached (50/50 or 5,000/5,000). Upgrade plan to add more consultants."` |
| **Resumes & Storage (`CV` count / MB)** | `/candidates` (`POST`/`PUT`), `/candidates/:id/cv`, `analyticsService.getWorkspaceStorageUsage` | Pre-upload check blocks new CV uploads with current MB/count and upgrade button; existing CVs stay downloadable. |
| **Bulk Resume Upload & CSV Import** | `POST /candidates/csv-import`, batch upload route flag; `frontend/src/hooks/useBulkResumeQueue.ts` | On Trial (`free`), bulk queue >1 CV & CSV Import show lock badge + `"Upgrade to Starter ($199/mo) for Bulk Upload & CSV Import"`. |
| **Open Job Requirements** | `POST /requirements` (and reopening closed jobs on `free` checks open status count < 5) | Prompts closing an existing job or upgrading to Starter for unlimited open jobs. |
| **Public Candidate Intake Links** | `POST /requirements/:id/public-form` (checks count < 1 on Trial) & `/application-forms` CRUD (Custom form builder gated to Growth) | Prompts Starter for unlimited links; prompts Growth (`$399/mo`) when opening Custom Intake Form Builder. |
| **SquadAI Credits (One-Time vs Monthly)** | `backend/src/services/ai/aiUsage.service.ts` (`checkQuota`, `recordUsage`, `getMonthlyUsageSummary`) | On Trial (`free`): counts **all-time** `creditSource = 'plan'` usage (`100` lifetime, no monthly reset). On exhaustion: prompts Starter (`$199/mo`) on Trial, or Growth / Credit Top-Up (`$59`/`$249`) on paid plans. |
| **Action Center AI Agent** | `aiUsage.service.ts` capability resolution (`actionCenterAgentEnabled`) | Locked on Trial with `"Upgrade to Starter ($199/mo) to unlock Action Center AI"`. |
| **Automation & SLA Rules** | `POST /automations/rules`, `/automations/rules/seed-defaults`, `PATCH .../toggle` | Trial blocked (`0` max); Starter capped at `3` rules (4th prompts Growth); Growth unlimited. |
| **Custom Fields** | `POST /custom-fields` | Trial blocked (`0` max); Starter capped at `5` fields (6th prompts Growth); Growth unlimited. |
| **Rate Masking / Role-Based Clearance** | User invite/edit `rateMasked` policy enforcement & placement financial views | Basic on Trial/Starter; full custom role-based clearance matrix on Growth/Custom. |
| **Audit Logs & Compliance / GDPR Exports** | `/candidates/:id/export`, `/compliance/workspace-export`, `/compliance/audit-logs` | Trial blocked; Starter keeps 30-day audit history without full compliance exports; Growth unlocks full history & GDPR/DSAR exports. |
| **Credit Top-Up Purchases** | `POST /api/v1/billing/checkout` (when `itemCode` is `credits_1000` or `credits_5000`) | Rejects Trial workspaces cleanly (`403`): *"Credit top-ups require an active Starter, Growth, or Custom subscription."* |

---

## 6. Backend API, Webhooks & Frontend Billing Design

### 6.1 Express Webhook & Billing Routes
- **Webhook Mounting Order (CRITICAL):**
  - Mount `POST /api/v1/webhooks/paddle` and `POST /api/v1/webhooks/dodopayments` in `backend/src/app.ts` **BEFORE** `app.use(express.json(...))` using `express.raw({ type: 'application/json' })` so signature verification hashes the exact raw HTTP body bytes.
- **Signature Verification:**
  - **Paddle:** Parse `Paddle-Signature: ts=<unix>;h1=<hex>`, enforce 5-minute replay tolerance, compute HMAC-SHA256 over `${ts}:${rawBody}` using active env's webhook secret, verify via `crypto.timingSafeEqual`.
  - **Dodo Payments:** Read `webhook-id`, `webhook-timestamp`, `webhook-signature` (Standard Webhooks), strip `whsec_` prefix and base64-decode secret, verify HMAC-SHA256 over `${webhookId}.${webhookTimestamp}.${rawBody}` via `crypto.timingSafeEqual`.
- **Authenticated Admin Billing Routes (`requireRole([UserRole.ADMINISTRATOR])`):**
  - `GET /api/v1/billing/config` — returns public provider state (`provider`, `paymentEnvironment`, `selfServeEnabled`, `plans`, `creditPacks`, `extraSeatPricing`, `trialStatus`). Never returns API keys or secrets.
  - `POST /api/v1/billing/checkout` — accepts `{ kind: 'plan' | 'credits' | 'extra_seats', planCode?, interval?: 'monthly' | 'annual', extraSeats?: number, packCode?, returnPath? }`, calls active adapter (`Paddle` `POST /transactions` or `Dodo` `POST /checkouts`), returns `{ checkoutUrl, sessionId }`.
  - `POST /api/v1/billing/portal` — generates an on-demand Customer Portal URL for updating cards, invoices, cancelling, or switching billing cycle.
  - `POST /api/v1/billing/seats` — adjusts `purchasedExtraSeats` on active subscription (synced with gateway proration API + `maxUsers` bounds).

### 6.2 Webhook Event Fulfillment (`prisma.$transaction`)
- Record `(provider, eventId)` in `PaymentWebhookEvent` first — if unique constraint fails, return `200 { deduplicated: true }`.
- **Subscription Activated / Updated / Renewed** (`subscription.activated`, `subscription.updated`, `subscription.active`, `subscription.renewed`):
  - Resolve tenant by `metadata.tenantId` → fallback lookup by `billingSubscriptionId` / `billingCustomerId`.
  - Map provider price/product ID back to `starter` or `growth` (+ `monthly` / `annual` interval & `purchasedExtraSeats`).
  - Update `TenantSubscription` (`planId`, `billingStatus: 'active'`, `billingCustomerId`, `billingSubscriptionId`, `billingCurrentPeriodEnd`, clear `trialReadOnly` state).
- **One-Time Payment / Credit Pack Completed** (`transaction.completed`, `payment.succeeded`):
  - If metadata/item matches `credits_1000` (`+1000`) or `credits_5000` (`+5000`), credit `purchasedCreditsBalance` & `purchasedCreditsTotal` and insert an `AiCreditPurchase` row referencing `{provider}:{transactionOrPaymentId}`.
- **Subscription Canceled / Past Due** (`subscription.canceled`, `subscription.cancelled`, `subscription.past_due`):
  - Mark `billingStatus` accordingly; if fully canceled at period end, move workspace into read-only / downgrade handling without wiping candidate/placement data.

### 6.3 Frontend Billing & Upgrade UI (`frontend/src/features/usage/UsageView.tsx` + Global Upgrade Modal)
- **Usage & Billing Page (`UsageView.tsx`):**
  - Top status card showing current tier (**14-Day Starter Trial** countdown badge or **Starter / Growth / Custom** status, **Next Renewal Date**, and **Sandbox Billing Mode** badge when `PAYMENT_ENVIRONMENT=sandbox`).
  - Usage meters for **Users (with extra seat counter)**, **Candidates**, **Resumes & Storage (MB/GB)**, **Open Jobs**, **Automation Rules / Custom Fields**, and **SquadAI Credits (Trial One-Time vs Monthly Reset + Top-Up Wallet)**.
  - **Monthly / Annual (~17% off)** billing toggle across Starter (`$199/mo` vs `$165/mo`) & Growth (`$399/mo` vs `$330/mo`).
  - Optional extra-seat selector right on checkout (`5–8` on Starter, `15–20` on Growth at `$35/user/mo`).
  - **Manage Billing & Invoices** button (opens hosted Paddle/Dodo Customer Portal).
  - **Buy AI Credits** buttons (`$59` for 1,000 / `$249` for 5,000), disabled on Trial with clear upgrade CTA.
  - `?checkout=success|cancelled` query handler shows confirmation toast and refreshes subscription summary.
- **In-App "Upgrade Required" Prompts:**
  - Reusable `UpgradePromptModal` triggered automatically whenever an API response returns `PLAN_LIMIT_REACHED`, `PLAN_FEATURE_LOCKED`, or `TRIAL_EXPIRED`, showing the exact reason (e.g., *"50/50 Trial Candidates Used"*), comparing current plan vs Starter/Growth, and navigating cleanly to checkout.

---

## 7. Implementation Execution Order (Once Approved)

1. **Phase 1 — Database & Plan Engine:**
   - Update `backend/prisma/schema.prisma`, create `backend/prisma/migrations/0014_saas_pricing_and_payment_gateway/migration.sql`, update `aiUsage.service.ts` (`DEFAULT_SAAS_PLANS`, one-time `free` trial credit query, new limit resolution + `assertWorkspaceCapability` / `assertQuotaLimit` helpers), and update `backend/src/scripts/setTenantPlan.ts`.
2. **Phase 2 — Limit, Trial & Work-Email Guards:**
   - Add work-email + 1-trial-per-domain signup check (`auth.controller.ts`), 14-day expiry + 15-day read-only middleware, and resource/feature checks across `user.service.ts`, candidates/CV/CSV import, requirements, intake forms, custom fields, automations, and compliance exports.
   - Add trial expiry notification & cleanup CLI/cron script (`trialLifecycleJob`).
3. **Phase 3 — Paddle Billing + Dodo Payments Integration:**
   - Add `backend/src/config/payment.config.ts` (`PAYMENT_PROVIDER`, `PAYMENT_ENVIRONMENT=sandbox|production`), `backend/src/services/billing/paymentGateway.service.ts` (Paddle + Dodo adapters + HMAC verifiers), update `backend/src/utils/errorSanitizer.ts`, mount raw-body webhooks in `backend/src/app.ts`, add `/billing/*` routes in `backend/src/routes/index.ts`, and update `.env.example`, `backend/.env.example`, and `docker-compose.yml`.
4. **Phase 4 — Frontend Billing & Upgrade Experience:**
   - Upgrade `frontend/src/features/usage/UsageView.tsx`, add global `UpgradePromptModal` interceptor for `PLAN_LIMIT_REACHED` / `PLAN_FEATURE_LOCKED` / `TRIAL_READ_ONLY`, update `useBulkResumeQueue.ts` & invite/CSV flows to surface friendly upgrade prompts.
5. **Phase 5 — Automated Tests & Verification:**
   - Add comprehensive unit tests (`backend/tests/unit/paymentBilling.test.ts`, `backend/tests/unit/planLimits.test.ts`), wire into `backend/tests/run-tests.ts`, run `prisma validate`, `tsc --noEmit`, backend unit tests, frontend build, and end-to-end sandbox webhook testing on both Paddle Sandbox & Dodo Test mode before switching `PAYMENT_ENVIRONMENT=production`.

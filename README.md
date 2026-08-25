# Failed Payment Recovery Agent

An agent that ingests failed payment records, uses an LLM to classify *why* each payment failed into one of four fixed recovery strategies, and then hands execution off entirely to a deterministic, auditable engine — with a live dashboard showing recovery progress, money recovered, and an honest list of unresolved exceptions.

---

## The core idea

Most "AI agent" demos let the model touch everything — timing, retries, business logic, all of it. That's a liability in a payments context: you cannot have a language model deciding how many times to charge a customer's card or when.

This system draws a hard line:

> **The LLM classifies. It never executes.**

The LLM reads a failure reason and returns exactly one of four fixed strings. That's its entire job. Every retry, every backoff delay, every stopping decision, every rupee moved is handled by plain, deterministic TypeScript that a human wrote and can read top to bottom — with no model in the loop.

---

## Architecture

```
┌─────────────────┐      ┌──────────────────────────────────────────┐      ┌─────────────────┐
│   Next.js App    │◄────►│              Fastify API                   │◄────►│   PostgreSQL     │
│   (Dashboard)     │  ▲   │                                            │      │   (via Prisma)   │
│                   │  │   │  ┌──────────────┐   ┌────────────────┐   │      └─────────────────┘
│  - Batch list     │  │   │  │ Classifier    │   │ Retry Engine    │   │
│  - Live detail     │  │   │  │ (LLM call)    │   │ (deterministic) │   │
│  - Audit trail     │  │   │  │               │   │                 │   │
└─────────────────┘  │   │  │ Groq API ──────┼──►│ Backoff logic   │   │
                       │   │  │ (classify only)│   │ Max-3 attempts  │   │
                       │   │  └──────────────┘   │ Action executors│   │
                       │   │                       └────────────────┘   │
                       │   │                                            │
                       │   │              Socket.io (live events)       │
                       └───┴────────────────────────────────────────────┘
```

**Two services, one schema.** The Next.js dashboard and the Fastify backend are separate processes that share a single Prisma schema and generated client — no duplicated data models, no drift between what the API writes and what the dashboard reads.

---

## Tech stack

| Layer | Technology |
|---|---|
| Frontend | Next.js (App Router), Tailwind CSS |
| Backend | Fastify |
| Database | PostgreSQL + Prisma ORM (driver adapter: `@prisma/adapter-pg`) |
| Real-time | Socket.io |
| LLM | Groq API (`openai/gpt-oss-20b`) — classification only |

---

## The AI boundary, explained precisely

This is the part that matters most for Track 3 judging, so here it is in full.

### What the LLM is allowed to do

The LLM sees exactly this per payment:
- `failureReason` (raw gateway text, e.g. *"Insufficient balance in account"*)
- `failureCode`
- `paymentMethod`
- `amount`

It must respond with exactly one of four strings:

| Strategy | Meaning |
|---|---|
| `RETRY_NOW` | Likely transient failure (network/gateway blip) — retry immediately |
| `RETRY_LATER` | Likely temporary condition (e.g. insufficient funds) — retry after a delay |
| `SEND_LINK` | Requires customer action (e.g. expired card) — no retry can succeed without it |
| `ESCALATE` | Fraud risk or hard decline — needs a human, not automation |

Plus a one-sentence `reasoning` string for the audit trail.

**That's the entire LLM surface area.** It never sees a batch. It never sees other payments. It never receives or returns a number related to time, attempts, or scheduling.

### What the LLM is never allowed to do

- Decide *when* a retry happens
- Decide *how many* retries occur
- Choose backoff duration
- Execute any action (send a link, mark a payment recovered, escalate to a queue)
- Write to `RetryAttempt`, `RecoveryAction`, or any table except the four fields it's scoped to on `FailedPayment`

### How the boundary is enforced, not just promised

This isn't a policy in a prompt that the model could ignore or hallucinate around — it's structural, in three layers:

**1. Schema-level separation.**
`RetryAttempt` has no `strategy` or `reasoning` field the classifier could ever populate. It is structurally impossible for classification output to leak into the retry ledger, because the columns don't exist there.

**2. Output validation, server-side.**
`server/src/services/classifier.ts` parses the LLM's JSON response and hard-validates the `strategy` field against the 4-value enum. If the model returns anything else — a typo, a 5th category, free text, malformed JSON — the code throws, and the record is **not** guessed at. It's routed to `ESCALATE` by the system (not the LLM) and logged as a classification failure. Nothing the model says outside the fixed enum ever reaches the database.

**3. Audit attribution, per action.**
Every single row in `AuditLog` — the immutable record of every decision the system makes — carries an `actor` field: `LLM_CLASSIFIER`, `DETERMINISTIC_ENGINE`, or `SYSTEM`. This means the boundary is *queryable*, not just asserted. Anyone (a judge, an auditor, future you) can pull up `/batches/[id]/audit` and see, in plain text:

- Every `LLM_CLASSIFIER` row is a classification decision, with the model's stated reasoning
- Every `DETERMINISTIC_ENGINE` row is a retry, backoff, action, or stopping-rule decision — made entirely in code
- Zero `LLM_CLASSIFIER` rows exist for retry timing, attempt counts, or action execution — because the code path that writes those rows never calls the LLM

### The deterministic engine, concretely

`server/src/services/retryEngine.ts` never imports an LLM client. It:

- Reads `MAX_RETRY_ATTEMPTS` and `RETRY_BACKOFF_SECONDS` from environment variables — fixed, human-set config, not model output
- Loops from attempt 1 to the max, applying the configured backoff before each attempt
- Stops the moment a retry succeeds, or the moment the attempt count hits the hard cap — both plain `if` statements
- Dispatches to one of four executors (`RETRY`, `SEND_LINK`, `ESCALATE`) purely based on the `strategy` string already written by the classifier — a `switch` statement, not a model call

---

## Data model

| Table | Purpose |
|---|---|
| `Batch` | One ingestion run; aggregate stats for the dashboard (recovery rate, ₹ recovered, live progress) |
| `FailedPayment` | A single failed payment record, its LLM-assigned strategy, and final outcome |
| `RetryAttempt` | Deterministic engine's retry ledger — attempt number, backoff used, gateway response. No strategy/reasoning fields exist here by design |
| `RecoveryAction` | The concrete action taken (retry / send-link / escalate) and its result |
| `AuditLog` | Immutable log of every decision, attributed to `LLM_CLASSIFIER`, `DETERMINISTIC_ENGINE`, or `SYSTEM` |

Amounts are stored in **paise** (`Int`), matching how Razorpay represents money internally.

---

## Synthetic dataset

50 records are generated per batch, covering 4 real-world failure categories with varied phrasing per category (the way different banks/gateways actually word the same underlying reason):

- Insufficient funds
- Card expired
- Bank decline
- Network error / gateway timeout

**Two deliberate edge cases are seeded in every batch:**

1. **A malformed record** — missing amount, empty failure reason. It's validated on ingestion, flagged `MALFORMED`, logged with `eventType: VALIDATION_ERROR`, and excluded from classification entirely. It still surfaces in the dashboard's exception list rather than being silently dropped.
2. **A simulated API timeout** — a normal, valid record flagged so its *first* retry attempt in the engine deliberately simulates a gateway timeout (`GATEWAY_TIMEOUT` response code), proving the retry/backoff logic actually handles a real execution failure mid-flow rather than only ever seeing happy paths.

---

## Running it locally

### Prerequisites
- Node.js, pnpm
- A PostgreSQL database (local or hosted — Neon/Railway/Supabase all work)
- A free Groq API key from [console.groq.com](https://console.groq.com)

### Setup

```bash
# from repo root
pnpm install

# set DATABASE_URL in .env (root) and server/.env
# set GROQ_API_KEY in server/.env

npx prisma migrate dev
npx prisma generate
```

### Run both services

```bash
# terminal 1 — backend
cd server
pnpm dev

# terminal 2 — dashboard
pnpm dev
```

Dashboard: `http://localhost:3000`
API: `http://localhost:4000`

### Demo flow

1. Open the dashboard, click **Generate New Batch** — creates 50 synthetic failed payments
2. Click into the batch, click **Classify Batch** — LLM assigns a strategy to each (a few seconds per record)
3. Click **Process Batch** — deterministic engine executes; watch the live feed, progress bar, recovery rate, and ₹ recovered update in real time via Socket.io
4. Scroll to **Exceptions** — see unrecovered, escalated, and malformed records, with reasoning, shown honestly rather than hidden
5. Click **View Audit Trail** — filter by actor to see the LLM/engine boundary made concrete, row by row

---

## Configuration

| Env var | Purpose | Default |
|---|---|---|
| `DATABASE_URL` | Postgres connection string | — |
| `GROQ_API_KEY` | LLM API key (classification only) | — |
| `MAX_RETRY_ATTEMPTS` | Hard stopping-rule cap, set by humans, not the LLM | `3` |
| `RETRY_BACKOFF_SECONDS` | Comma-separated backoff delays per attempt (compressed to seconds for live demo purposes — a production deployment would use minutes/hours) | `3,8,15` |

---

## Honest limitations

- Retry/gateway/link-payment outcomes are simulated with fixed probabilities, not connected to a real payment gateway — this is a buildathon demo, not a production integration.
- Backoff timing is compressed to seconds for demo watchability; the *logic* (exponential-style staged backoff, configurable via env, hard-capped attempts) is the same shape a production system would use, just with production-scale delays.
- Classification runs sequentially per record with a small pacing delay to stay within free-tier LLM rate limits; a production system would batch/parallelize with proper concurrency control.

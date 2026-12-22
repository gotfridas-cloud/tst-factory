# Payments Sandbox API

A sandbox payments API for testing payment integrations. It runs on Node.js 20 and keeps everything in memory: there is no database and no authentication. Restarting the server clears all data.

## Requirements

- Node.js 20.19 or newer (CI runs on Node.js 20)
- npm

## Setup

```sh
git clone https://github.com/gotfridas-cloud/tst-factory.git
cd tst-factory
npm install
```

## Run

```sh
npm start
```

The server listens on port 3000. Configuration comes from environment variables:

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | HTTP port |
| `THREE_DS_REDIRECT_BASE_URL` | `https://3ds.sandbox.invalid/challenge` | Base of the simulated 3-D Secure `redirect_url` (the payment id is appended) |
| `WEBHOOK_URL` | (unset: webhooks off) | URL that receives [webhook](#webhooks) events |
| `WEBHOOK_SECRET` | (unset) | Key for the webhook HMAC-SHA256 signature. Required when `WEBHOOK_URL` is set. |

Check that it's running:

```sh
curl -i http://localhost:3000/health
```

```http
HTTP/1.1 200 OK
Content-Type: application/json; charset=utf-8

{"status":"ok"}
```

## Test and lint

```sh
npm test       # Jest + Supertest
npm run lint   # ESLint
```

GitHub Actions runs `npm run lint` and `npm test` on Node.js 20 for every pull request and every push to `main` (workflow: `.github/workflows/ci.yml`). The `lint-and-test` check must pass before a pull request can be merged.

## Endpoints

| Method | Path | Description |
|---|---|---|
| GET | `/health` | Returns `200` with `{"status":"ok"}` |
| POST | `/payments` | Creates a payment |
| GET | `/payments/{id}` | Returns a payment |
| POST | `/payments/{id}/3ds` | Completes a 3-D Secure challenge |
| POST | `/payments/{id}/capture` | Captures an authorized payment (full or partial) |
| POST | `/payments/{id}/void` | Voids an authorized payment |

### POST /payments

Creates a payment. Requires an `Idempotency-Key` header (1–255 characters).

Request body:

| Field | Type | Rules |
|---|---|---|
| `amount` | integer | Amount in minor units (cents, pence), greater than 0. Fractions and strings are rejected. |
| `currency` | string | `EUR`, `USD` or `GBP` (uppercase) |
| `card.number` | string | One of the [test cards](#test-cards) (digits only, no spaces) |

Unknown fields are ignored.

The payment is processed before the response is sent, so the `201` response already shows the outcome for the card used: `authorized`, `failed` (with a `failure_code`), or `requires_action`. A processor outage returns `502` and creates no payment.

```sh
curl -i -X POST http://localhost:3000/payments \
  -H "Content-Type: application/json" \
  -H "Idempotency-Key: order-1001" \
  -d '{"amount":1050,"currency":"EUR","card":{"number":"4242424242424242"}}'
```

```http
HTTP/1.1 201 Created
Content-Type: application/json; charset=utf-8

{"id":"pay_eb6035bb-72f3-4d08-bf01-78c8a8950793","status":"authorized","amount":1050,"currency":"EUR","card":{"last4":"4242"},"captured_amount":null,"failure_code":null,"redirect_url":null,"three_ds":null,"created_at":"2026-12-22T08:36:44.085Z","updated_at":"2026-12-22T08:36:44.085Z"}
```

The full card number is never stored or returned. Only the last 4 digits are kept.

**Idempotency**

- Same `Idempotency-Key` and same body (`amount`, `currency`, `card.number`): returns the original payment with `201`. No new payment is created.
- Same `Idempotency-Key` and a different body: `422` with `idempotency_key_reused`.
- A request rejected with `400` does not use up its key.

### GET /payments/{id}

Returns the full payment with `200`, or `404` with `payment_not_found` if no payment has that id.

```sh
curl -i http://localhost:3000/payments/pay_eb6035bb-72f3-4d08-bf01-78c8a8950793
```

```http
HTTP/1.1 200 OK
Content-Type: application/json; charset=utf-8

{"id":"pay_eb6035bb-72f3-4d08-bf01-78c8a8950793","status":"authorized","amount":1050,"currency":"EUR","card":{"last4":"4242"},"captured_amount":null,"failure_code":null,"redirect_url":null,"three_ds":null,"created_at":"2026-12-22T08:36:44.085Z","updated_at":"2026-12-22T08:36:44.085Z"}
```

### 3-D Secure

The 3-D Secure test card (`4000000000003220`) creates a payment with `status: "requires_action"`, a `redirect_url`, and a `three_ds` object:

```json
{
  "id": "pay_…",
  "status": "requires_action",
  "redirect_url": "https://3ds.sandbox.invalid/challenge/pay_…",
  "three_ds": { "status": "pending", "expires_at": "2026-12-22T10:10:00.000Z", "completed_at": null }
}
```

The sandbox doesn't host a challenge page. `redirect_url` shows where a real bank page would be (set the base with `THREE_DS_REDIRECT_BASE_URL`). Finish the challenge by posting its result:

```sh
curl -i -X POST http://localhost:3000/payments/pay_…/3ds \
  -H "Content-Type: application/json" \
  -d '{"result":"success"}'
```

| `result` | Payment status | `three_ds.status` | `failure_code` |
|---|---|---|---|
| `success` | `authorized` | `succeeded` | `null` |
| `fail` | `failed` | `failed` | `three_ds_failed` |
| (no result within 10 minutes) | `failed` | `expired` | `three_ds_expired` |

`POST /payments/{id}/3ds` returns `200` with the updated payment. It returns `409` if the challenge was already completed (`three_ds_already_completed`), has expired (`three_ds_expired`), or the payment never needed 3-D Secure (`three_ds_not_required`).

Other payments have `redirect_url: null` and `three_ds: null`.

### Capture and void

`POST /payments/{id}/capture` captures an `authorized` payment and returns `200` with the payment (`status: "captured"`, `captured_amount`).

- No body, or `{}`: captures the full authorized amount.
- `{"amount": 2500}`: captures part of it. The amount must be a positive integer in minor units and can't be more than the authorized `amount` (`400 amount_exceeds_authorized`).
- A payment can be captured once. A second capture returns `409 payment_already_captured`, even after a partial capture.
- Capturing a payment that isn't `authorized` returns `409 invalid_state_transition`.

```sh
curl -i -X POST http://localhost:3000/payments/pay_…/capture \
  -H "Content-Type: application/json" \
  -d '{"amount":2500}'
```

`POST /payments/{id}/void` voids an `authorized` payment (`status: "voided"`). Any other status returns `409 invalid_state_transition`.

```sh
curl -i -X POST http://localhost:3000/payments/pay_…/void
```

Concurrent requests are applied one at a time, so concurrent captures can never capture more than the authorized amount: only the first succeeds, and the rest get `409`.

### Webhooks

Set `WEBHOOK_URL` and `WEBHOOK_SECRET` to receive an event on every payment status change (including the change made while a payment is created, such as `pending` → `authorized`). Webhooks are off when `WEBHOOK_URL` is unset. The server refuses to start if `WEBHOOK_URL` is set without `WEBHOOK_SECRET`.

Each event is a `POST` with a JSON body:

```json
{
  "id": "evt_5038de60-a305-449b-a3e6-1f98064ae9af",
  "type": "payment.status_changed",
  "created_at": "2026-12-22T10:00:00.000Z",
  "data": {
    "previous_status": "pending",
    "status": "authorized",
    "payment": { "id": "pay_…", "status": "authorized", "amount": 1050, "currency": "EUR", "card": { "last4": "4242" }, "…": "…" }
  }
}
```

`data.payment` is the payment as it was right after the change.

Headers:

| Header | Value |
|---|---|
| `X-Webhook-Signature` | `sha256=` followed by the hex HMAC-SHA256 of the raw request body, keyed with `WEBHOOK_SECRET` |
| `X-Webhook-Id` | The event id. It stays the same across retries, so you can use it to ignore duplicates. |

Verifying a signature in Node.js:

```js
const crypto = require('node:crypto');

function isValid(rawBody, signatureHeader, secret) {
  const expected = 'sha256=' + crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  return signatureHeader.length === expected.length
    && crypto.timingSafeEqual(Buffer.from(signatureHeader), Buffer.from(expected));
}
```

Delivery:

- Any `2xx` response counts as delivered, and the event is never sent again.
- Any other response (including redirects, which aren't followed), a network error, or no response within 5 seconds is retried up to 3 times, after 1, 2 and 4 seconds. After the 4th failed attempt the event is dropped and a warning is logged.
- Events for the same payment are delivered in order. A later event waits until the earlier one is delivered or dropped.
- Delivery happens in the background and never delays or changes API responses.

### Test cards

Only these card numbers are accepted. Any other number returns `400`: `unsupported_card` if it is a valid card number, or `invalid_card` if it isn't.

| Card number | Result |
|---|---|
| `4242424242424242` | Always succeeds: `201`, `status: "authorized"` |
| `4000000000009995` | Declined, insufficient funds: `201`, `status: "failed"`, `failure_code: "insufficient_funds"` |
| `4000000000003220` | Triggers 3-D Secure: `201`, `status: "requires_action"` |
| `4000000000000119` | Simulated processor outage: `502` with `processor_unavailable`. No payment is stored and the `Idempotency-Key` isn't used up, so the request can be retried. |

### Payment statuses

```text
pending ──> authorized ──> captured
   │            └────────> voided
   ├──────> failed
   └──────> requires_action ──> authorized
                    └─────────> failed
```

| From | Allowed next statuses |
|---|---|
| `pending` | `authorized`, `failed`, `requires_action` |
| `requires_action` | `authorized`, `failed` |
| `authorized` | `captured`, `voided` |
| `captured`, `failed`, `voided` | none (final) |

Any other transition is rejected with `409` and `invalid_state_transition`. Each change updates the payment's `updated_at`.

### Card data

Only the last 4 digits of a card number are ever returned or logged. The full number is used to validate the request, then dropped. The service doesn't log request bodies.

## Errors

Errors return a JSON body with a machine-readable `code`:

```json
{"error":{"code":"invalid_amount","message":"amount must be a positive integer in minor units."}}
```

| HTTP | Code | When |
|---|---|---|
| 400 | `invalid_json` | The body is not valid JSON |
| 400 | `invalid_request` | The body is not a JSON object, or could not be read |
| 400 | `invalid_amount` | `amount` is missing (create), not an integer, or not greater than 0 |
| 400 | `invalid_currency` | `currency` is not `EUR`, `USD` or `GBP` |
| 400 | `invalid_card` | `card.number` is missing, not 12–19 digits, or fails the Luhn check |
| 400 | `unsupported_card` | `card.number` is a valid card number but not one of the test cards |
| 400 | `amount_exceeds_authorized` | The capture amount is more than the authorized amount |
| 400 | `invalid_3ds_result` | `result` is not `success` or `fail` |
| 400 | `idempotency_key_missing` | The `Idempotency-Key` header is missing or blank |
| 400 | `idempotency_key_invalid` | The `Idempotency-Key` header is longer than 255 characters |
| 404 | `payment_not_found` | No payment has the requested id |
| 409 | `invalid_state_transition` | The payment's current status doesn't allow the requested change |
| 409 | `payment_already_captured` | The payment was already captured |
| 409 | `three_ds_not_required` | The payment doesn't use 3-D Secure |
| 409 | `three_ds_already_completed` | The 3-D Secure challenge was already completed |
| 409 | `three_ds_expired` | The 3-D Secure challenge expired (10 minutes) and the payment failed |
| 422 | `idempotency_key_reused` | The `Idempotency-Key` was already used with a different body |
| 500 | `internal_error` | Unexpected server error |
| 502 | `processor_unavailable` | Simulated processor outage (test card `4000000000000119`). Nothing is stored. |

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for the branch, commit, and pull request rules and the Definition of Done. Changes are listed in [CHANGELOG.md](CHANGELOG.md).

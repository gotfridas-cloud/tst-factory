# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- PAY-5: `POST /payments` now processes the payment before responding and returns the resulting status (`authorized`, `failed` or `requires_action`) instead of `pending`.

### Added

- PAY-8: Webhooks: a `payment.status_changed` event goes to `WEBHOOK_URL` on every status change, signed with HMAC-SHA256 (`X-Webhook-Signature`, keyed with `WEBHOOK_SECRET`). Non-2xx responses are retried 3 times after 1, 2 and 4 seconds; delivery stops after the first success.
- PAY-7: `POST /payments/{id}/capture` (full or partial, never above the authorized amount; a second capture returns `409 payment_already_captured`) and `POST /payments/{id}/void` (authorized payments only). Concurrent captures can't exceed the authorized amount. Payments have a `captured_amount` field.
- PAY-6: 3-D Secure: the 3DS test card returns `requires_action` with `redirect_url` and `three_ds`; `POST /payments/{id}/3ds` with `result=success|fail` moves the payment to `authorized` or `failed`; incomplete challenges fail after 10 minutes (`three_ds_expired`); completing twice returns `409 three_ds_already_completed`. New `THREE_DS_REDIRECT_BASE_URL` setting.
- PAY-5: Test cards: `4242424242424242` (authorized), `4000000000009995` (failed, `insufficient_funds`), `4000000000003220` (requires 3-D Secure), `4000000000000119` (`502 processor_unavailable`, nothing stored). Payments have a `failure_code` field. Other card numbers return `400 unsupported_card`.
- PAY-4: Payment state machine (`pending->authorized->captured`, `pending->failed`, `authorized->voided`, `pending->requires_action->authorized|failed`); any other transition returns `409 invalid_state_transition`. Payments now include `updated_at`.
- PAY-3: `GET /payments/{id}` returns the full payment (`200`) or `404 payment_not_found`. Tests confirm only the last 4 card digits appear in responses and console output.
- PAY-2: `POST /payments` with validation (integer minor-unit amount, EUR/USD/GBP, Luhn-checked card number), machine-readable `400` error codes, and `Idempotency-Key` handling (same body returns the original payment, different body returns `422 idempotency_key_reused`). Only the last 4 card digits are kept.
- PAY-1: Express app scaffold with `npm start` / `npm test` / `npm run lint`, `GET /health` (200), Jest + Supertest, ESLint, GitHub Actions CI (lint + tests on Node.js 20 for every PR), required `lint-and-test` check on `main`, and README setup and run steps.
- PAY-0: Repository workflow: `CONTRIBUTING.md` with the Definition of Done, pull request template, this changelog, `docs/agent-log.md`, and branch protection on `main` (pull request required).

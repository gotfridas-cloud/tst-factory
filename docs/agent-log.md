# Agent log

One row per ticket, added in the same pull request as the work.

| Ticket | Agent | Date | Result | Issues found |
|---|---|---|---|---|
| [PAY-0](https://github.com/gotfridas-cloud/tst-factory/issues/1) | Droid (Factory) | 2026-12-22 | Added CONTRIBUTING.md (Definition of Done), PR template, CHANGELOG.md, this log. Protected `main`: pull request required, admins included. | [#12](https://github.com/gotfridas-cloud/tst-factory/issues/12): the required CI status check can only be added once CI exists (PAY-1). |
| [PAY-1](https://github.com/gotfridas-cloud/tst-factory/issues/2) | Droid (Factory) | 2026-12-22 | Express 5 scaffold, GET /health, Jest + Supertest (2 tests), ESLint 10, CI workflow on Node.js 20, README setup steps. Made `lint-and-test` a required check on `main` (closes #12). | [#14](https://github.com/gotfridas-cloud/tst-factory/issues/14): dev-only npm audit advisories (glob/minimatch via Jest). |
| [PAY-2](https://github.com/gotfridas-cloud/tst-factory/issues/3) | Droid (Factory) | 2026-12-22 | POST /payments: validation with 400 error codes, Idempotency-Key replay and 422 on body mismatch, in-memory store, last 4 card digits only. 50 tests pass. | None |
| [PAY-3](https://github.com/gotfridas-cloud/tst-factory/issues/4) | Droid (Factory) | 2026-12-22 | GET /payments/{id} with 200 / 404 payment_not_found; tests check that responses and console output contain only the last 4 card digits. 56 tests pass. | None |
| [PAY-4](https://github.com/gotfridas-cloud/tst-factory/issues/5) | Droid (Factory) | 2026-12-22 | State machine with 409 invalid_state_transition, status-change hook, updated_at. Unit tests cover all 36 status pairs (7 allowed, 29 disallowed). 140 tests pass. | None |
| [PAY-5](https://github.com/gotfridas-cloud/tst-factory/issues/6) | Droid (Factory) | 2026-12-22 | Four test cards with synchronous processing through the state machine, failure_code, 502 processor_unavailable with nothing stored, 400 unsupported_card. 157 tests pass. | None |
| [PAY-6](https://github.com/gotfridas-cloud/tst-factory/issues/7) | Droid (Factory) | 2026-12-22 | 3-D Secure: redirect_url + three_ds, POST /payments/{id}/3ds, 10-minute expiry (timer + on-access check), 409 on double completion/expiry/not required. 187 tests pass. | None |
| [PAY-7](https://github.com/gotfridas-cloud/tst-factory/issues/8) | Droid (Factory) | 2026-12-22 | Capture (full/partial, 400 above authorized, 409 second capture) and void (authorized only); 10-way concurrent capture test. 214 tests pass. | None |
| [PAY-8](https://github.com/gotfridas-cloud/tst-factory/issues/9) | Droid (Factory) | 2026-12-22 | Webhooks with HMAC-SHA256 signature, 3 retries at 1/2/4 s, no redelivery after success, per-payment ordering; tested with a real mock HTTP receiver and an end-to-end smoke run. 241 tests pass. | None |

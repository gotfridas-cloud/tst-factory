const request = require('supertest');
const { createApp } = require('../src/app');
const { createPaymentStore } = require('../src/payments/store');

const VALID_BODY = { amount: 1050, currency: 'EUR', card: { number: '4242424242424242' } };

function post(app, body, key = 'key-1') {
  const req = request(app).post('/payments');
  if (key !== null) req.set('Idempotency-Key', key);
  return req.send(body);
}

describe('POST /payments', () => {
  let app;
  let store;

  beforeEach(() => {
    store = createPaymentStore();
    app = createApp({ store, now: () => new Date('2026-12-22T10:00:00.000Z') });
  });

  describe('success', () => {
    it('returns 201 with id and status authorized for the success card', async () => {
      const res = await post(app, VALID_BODY);

      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        id: expect.stringMatching(/^pay_[0-9a-f-]{36}$/),
        status: 'authorized',
        amount: 1050,
        currency: 'EUR',
        card: { last4: '4242' },
        captured_amount: null,
        failure_code: null,
        redirect_url: null,
        three_ds: null,
        created_at: '2026-12-22T10:00:00.000Z',
        updated_at: '2026-12-22T10:00:00.000Z',
      });
    });

    it.each(['EUR', 'USD', 'GBP'])('accepts currency %s', async (currency) => {
      const res = await post(app, { ...VALID_BODY, currency });

      expect(res.status).toBe(201);
      expect(res.body.currency).toBe(currency);
    });

    it('never returns or stores the full card number', async () => {
      const res = await post(app, VALID_BODY);

      expect(JSON.stringify(res.body)).not.toContain('4242424242424242');
      expect(JSON.stringify(store.get(res.body.id))).not.toContain('4242424242424242');
    });

    it('stores the amount as an integer', async () => {
      const res = await post(app, { ...VALID_BODY, amount: 1 });

      expect(Number.isInteger(store.get(res.body.id).amount)).toBe(true);
      expect(store.get(res.body.id).amount).toBe(1);
    });

    it('accepts the largest safe integer amount', async () => {
      const res = await post(app, { ...VALID_BODY, amount: Number.MAX_SAFE_INTEGER });

      expect(res.status).toBe(201);
      expect(res.body.amount).toBe(Number.MAX_SAFE_INTEGER);
    });
  });

  describe('validation', () => {
    it.each([
      ['missing', undefined],
      ['zero', 0],
      ['negative', -100],
      ['a fraction', 10.5],
      ['a string', '1050'],
      ['null', null],
      ['above the safe integer range', Number.MAX_SAFE_INTEGER + 1],
    ])('rejects amount that is %s with invalid_amount', async (_label, amount) => {
      const res = await post(app, { ...VALID_BODY, amount });

      expect(res.status).toBe(400);
      expect(res.body).toEqual({ error: { code: 'invalid_amount', message: expect.any(String) } });
    });

    it.each([
      ['missing', undefined],
      ['lowercase', 'eur'],
      ['unsupported', 'JPY'],
      ['a number', 978],
    ])('rejects currency that is %s with invalid_currency', async (_label, currency) => {
      const res = await post(app, { ...VALID_BODY, currency });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('invalid_currency');
    });

    it.each([
      ['missing', undefined],
      ['a string instead of an object', '4242424242424242'],
      ['missing number', {}],
      ['a numeric number', { number: 4242424242424242 }],
      ['containing spaces', { number: '4242 4242 4242 4242' }],
      ['too short', { number: '42424242424' }],
      ['too long', { number: '42424242424242424242' }],
      ['failing the Luhn check', { number: '4242424242424241' }],
    ])('rejects card that is %s with invalid_card', async (_label, card) => {
      const res = await post(app, { ...VALID_BODY, card });

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('invalid_card');
    });

    it('rejects an array body with invalid_request', async () => {
      const res = await post(app, [VALID_BODY]);

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('invalid_request');
    });

    it('rejects a non-JSON body with invalid_request', async () => {
      const res = await request(app)
        .post('/payments')
        .set('Idempotency-Key', 'key-1')
        .set('Content-Type', 'text/plain')
        .send('amount=1050');

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('invalid_request');
    });

    it('rejects malformed JSON with invalid_json', async () => {
      const res = await request(app)
        .post('/payments')
        .set('Idempotency-Key', 'key-1')
        .set('Content-Type', 'application/json')
        .send('{"amount": 1050,');

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('invalid_json');
    });

    it('rejects a missing Idempotency-Key with idempotency_key_missing', async () => {
      const res = await post(app, VALID_BODY, null);

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('idempotency_key_missing');
    });

    it('rejects a blank Idempotency-Key with idempotency_key_missing', async () => {
      const res = await post(app, VALID_BODY, '   ');

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('idempotency_key_missing');
    });

    it('rejects an Idempotency-Key longer than 255 characters with idempotency_key_invalid', async () => {
      const res = await post(app, VALID_BODY, 'k'.repeat(256));

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('idempotency_key_invalid');
    });

    it('does not consume the Idempotency-Key when the request is invalid', async () => {
      await post(app, { ...VALID_BODY, amount: 0 }, 'key-x');
      const res = await post(app, VALID_BODY, 'key-x');

      expect(res.status).toBe(201);
    });
  });

  describe('idempotency', () => {
    it('returns the original payment for the same key and the same body', async () => {
      const first = await post(app, VALID_BODY, 'same-key');
      const second = await post(app, VALID_BODY, 'same-key');

      expect(second.status).toBe(201);
      expect(second.body).toEqual(first.body);
    });

    it('treats the same fields in a different order as the same body', async () => {
      const first = await post(app, VALID_BODY, 'same-key');
      const second = await post(
        app,
        { card: { number: '4242424242424242' }, currency: 'EUR', amount: 1050 },
        'same-key',
      );

      expect(second.status).toBe(201);
      expect(second.body.id).toBe(first.body.id);
    });

    it.each([
      ['amount', { ...VALID_BODY, amount: 1051 }],
      ['currency', { ...VALID_BODY, currency: 'USD' }],
      ['card', { ...VALID_BODY, card: { number: '4000000000009995' } }],
    ])('returns 422 for the same key with a different %s', async (_label, body) => {
      await post(app, VALID_BODY, 'same-key');
      const res = await post(app, body, 'same-key');

      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('idempotency_key_reused');
    });

    it('keeps the original payment after a 422', async () => {
      const first = await post(app, VALID_BODY, 'same-key');
      await post(app, { ...VALID_BODY, amount: 1 }, 'same-key');
      const replay = await post(app, VALID_BODY, 'same-key');

      expect(replay.body).toEqual(first.body);
    });

    it('creates separate payments for different keys', async () => {
      const a = await post(app, VALID_BODY, 'key-a');
      const b = await post(app, VALID_BODY, 'key-b');

      expect(a.body.id).not.toBe(b.body.id);
    });

    it('creates one payment for concurrent requests with the same key', async () => {
      const results = await Promise.all(
        Array.from({ length: 5 }, () => post(app, VALID_BODY, 'race-key')),
      );

      expect(new Set(results.map((r) => r.body.id)).size).toBe(1);
      expect(results.every((r) => r.status === 201)).toBe(true);
    });
  });
});

const request = require('supertest');
const { createApp } = require('../src/app');

const CARDS = {
  success: '4242424242424242',
  declined: '4000000000009995',
  threeDs: '4000000000003220',
};

let keyCounter = 0;

function create(app, card = CARDS.success, amount = 10000) {
  keyCounter += 1;
  return request(app)
    .post('/payments')
    .set('Idempotency-Key', `cv-${keyCounter}`)
    .send({ amount, currency: 'EUR', card: { number: card } });
}

function capture(app, id, body) {
  const req = request(app).post(`/payments/${id}/capture`);
  return body === undefined ? req : req.send(body);
}

function voidPayment(app, id) {
  return request(app).post(`/payments/${id}/void`);
}

async function paymentIn(app, status) {
  if (status === 'authorized') return (await create(app)).body;
  if (status === 'failed') return (await create(app, CARDS.declined)).body;
  if (status === 'requires_action') return (await create(app, CARDS.threeDs)).body;
  const authorized = (await create(app)).body;
  if (status === 'captured') return (await capture(app, authorized.id)).body;
  if (status === 'voided') return (await voidPayment(app, authorized.id)).body;
  throw new Error(`no setup for ${status}`);
}

describe('POST /payments/:id/capture', () => {
  let app;

  beforeEach(() => {
    app = createApp();
  });

  it('captures the full authorized amount when no body is sent', async () => {
    const payment = await paymentIn(app, 'authorized');
    const res = await capture(app, payment.id);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: payment.id, status: 'captured', amount: 10000, captured_amount: 10000 });
  });

  it('captures the full amount for an empty JSON body', async () => {
    const payment = await paymentIn(app, 'authorized');
    const res = await capture(app, payment.id, {});

    expect(res.body.captured_amount).toBe(10000);
  });

  it('captures exactly the authorized amount when given', async () => {
    const payment = await paymentIn(app, 'authorized');
    const res = await capture(app, payment.id, { amount: 10000 });

    expect(res.status).toBe(200);
    expect(res.body.captured_amount).toBe(10000);
  });

  it('captures a partial amount', async () => {
    const payment = await paymentIn(app, 'authorized');
    const res = await capture(app, payment.id, { amount: 2500 });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'captured', amount: 10000, captured_amount: 2500 });
    expect((await request(app).get(`/payments/${payment.id}`)).body.captured_amount).toBe(2500);
  });

  it('rejects an amount above the authorized amount with 400 amount_exceeds_authorized', async () => {
    const payment = await paymentIn(app, 'authorized');
    const res = await capture(app, payment.id, { amount: 10001 });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('amount_exceeds_authorized');
    expect((await request(app).get(`/payments/${payment.id}`)).body.status).toBe('authorized');
  });

  it.each([
    ['zero', 0],
    ['negative', -1],
    ['a fraction', 10.5],
    ['a string', '100'],
    ['null', null],
  ])('rejects an amount that is %s with 400 invalid_amount', async (_label, amount) => {
    const payment = await paymentIn(app, 'authorized');
    const res = await capture(app, payment.id, { amount });

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('invalid_amount');
  });

  it('rejects an array body with 400 invalid_request', async () => {
    const payment = await paymentIn(app, 'authorized');
    const res = await capture(app, payment.id, [1]);

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('invalid_request');
  });

  it('returns 409 payment_already_captured for a second capture', async () => {
    const payment = await paymentIn(app, 'authorized');
    await capture(app, payment.id, { amount: 1000 });
    const res = await capture(app, payment.id, { amount: 1000 });

    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('payment_already_captured');
    expect((await request(app).get(`/payments/${payment.id}`)).body.captured_amount).toBe(1000);
  });

  it.each(['failed', 'requires_action', 'voided'])(
    'returns 409 invalid_state_transition for a %s payment',
    async (status) => {
      const payment = await paymentIn(app, status);
      const res = await capture(app, payment.id);

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('invalid_state_transition');
      expect((await request(app).get(`/payments/${payment.id}`)).body.status).toBe(status);
    },
  );

  it('returns 404 payment_not_found for an unknown payment', async () => {
    const res = await capture(app, 'pay_missing');

    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('payment_not_found');
  });

  it('lets only one of many concurrent captures succeed and never exceeds the authorized amount', async () => {
    const payment = await paymentIn(app, 'authorized');
    const results = await Promise.all(
      Array.from({ length: 10 }, () => capture(app, payment.id, { amount: 6000 })),
    );

    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 409)).toHaveLength(9);
    const final = (await request(app).get(`/payments/${payment.id}`)).body;
    expect(final.captured_amount).toBe(6000);
    expect(final.captured_amount).toBeLessThanOrEqual(final.amount);
  });

  it('keeps captured_amount null until a capture happens', async () => {
    const payment = await paymentIn(app, 'authorized');

    expect(payment.captured_amount).toBeNull();
  });
});

describe('POST /payments/:id/void', () => {
  let app;

  beforeEach(() => {
    app = createApp();
  });

  it('voids an authorized payment', async () => {
    const payment = await paymentIn(app, 'authorized');
    const res = await voidPayment(app, payment.id);

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ id: payment.id, status: 'voided', captured_amount: null });
  });

  it.each(['captured', 'voided', 'failed', 'requires_action'])(
    'returns 409 invalid_state_transition for a %s payment',
    async (status) => {
      const payment = await paymentIn(app, status);
      const res = await voidPayment(app, payment.id);

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('invalid_state_transition');
      expect((await request(app).get(`/payments/${payment.id}`)).body.status).toBe(status);
    },
  );

  it('returns 404 payment_not_found for an unknown payment', async () => {
    const res = await voidPayment(app, 'pay_missing');

    expect(res.status).toBe(404);
  });

  it('cannot capture after a void, or void after a capture', async () => {
    const a = await paymentIn(app, 'authorized');
    const b = await paymentIn(app, 'authorized');
    await voidPayment(app, a.id);
    await capture(app, b.id);

    expect((await capture(app, a.id)).status).toBe(409);
    expect((await voidPayment(app, b.id)).status).toBe(409);
  });

  it('lets only one of a concurrent capture and void succeed', async () => {
    const payment = await paymentIn(app, 'authorized');
    const [c, v] = await Promise.all([capture(app, payment.id), voidPayment(app, payment.id)]);

    expect([c.status, v.status].sort()).toEqual([200, 409]);
  });
});

describe('capture after 3-D Secure', () => {
  it('captures a payment authorized through 3-D Secure', async () => {
    const app = createApp();
    const payment = await paymentIn(app, 'requires_action');
    await request(app).post(`/payments/${payment.id}/3ds`).send({ result: 'success' });
    const res = await capture(app, payment.id, { amount: 1 });

    expect(res.status).toBe(200);
    expect(res.body.captured_amount).toBe(1);
  });
});

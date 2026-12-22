const request = require('supertest');
const { createApp } = require('../src/app');
const { createPaymentStore } = require('../src/payments/store');
const { TEST_CARDS } = require('../src/payments/processor');
const { isLuhnValid } = require('../src/payments/luhn');

const CARDS = {
  success: '4242424242424242',
  declined: '4000000000009995',
  threeDs: '4000000000003220',
  processorError: '4000000000000119',
};

function post(app, number, key = 'card-key', amount = 1500) {
  return request(app)
    .post('/payments')
    .set('Idempotency-Key', key)
    .send({ amount, currency: 'USD', card: { number: number } });
}

describe('test cards', () => {
  let store;
  let app;

  beforeEach(() => {
    store = createPaymentStore();
    app = createApp({ store });
  });

  it('defines exactly the four documented cards, all Luhn-valid', () => {
    expect(Object.keys(TEST_CARDS).sort()).toEqual(Object.values(CARDS).sort());
    Object.keys(TEST_CARDS).forEach((number) => expect(isLuhnValid(number)).toBe(true));
  });

  describe('success card 4242424242424242', () => {
    it('returns 201 with status authorized', async () => {
      const res = await post(app, CARDS.success);

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ status: 'authorized', failure_code: null, card: { last4: '4242' } });
    });

    it('stores the authorized payment', async () => {
      const res = await post(app, CARDS.success);
      const got = await request(app).get(`/payments/${res.body.id}`);

      expect(got.body.status).toBe('authorized');
    });
  });

  describe('declined card 4000000000009995', () => {
    it('returns 201 with status failed and failure_code insufficient_funds', async () => {
      const res = await post(app, CARDS.declined);

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ status: 'failed', failure_code: 'insufficient_funds', card: { last4: '9995' } });
    });

    it('replays the failed payment for the same Idempotency-Key', async () => {
      const first = await post(app, CARDS.declined, 'decline-key');
      const replay = await post(app, CARDS.declined, 'decline-key');

      expect(replay.status).toBe(201);
      expect(replay.body).toEqual(first.body);
    });
  });

  describe('3-D Secure card 4000000000003220', () => {
    it('returns 201 with status requires_action', async () => {
      const res = await post(app, CARDS.threeDs);

      expect(res.status).toBe(201);
      expect(res.body).toMatchObject({ status: 'requires_action', failure_code: null, card: { last4: '3220' } });
    });
  });

  describe('processor error card 4000000000000119', () => {
    it('returns 502 with processor_unavailable', async () => {
      const res = await post(app, CARDS.processorError);

      expect(res.status).toBe(502);
      expect(res.body).toEqual({ error: { code: 'processor_unavailable', message: expect.any(String) } });
    });

    it('stores no payment', async () => {
      const save = jest.spyOn(store, 'save');
      await post(app, CARDS.processorError);

      expect(save).not.toHaveBeenCalled();
    });

    it('does not use up the Idempotency-Key', async () => {
      await post(app, CARDS.processorError, 'retry-key');
      const retry = await post(app, CARDS.success, 'retry-key', 999);

      expect(retry.status).toBe(201);
      expect(retry.body.status).toBe('authorized');
    });

    it('returns 502 again when retried with the same key and body', async () => {
      await post(app, CARDS.processorError, 'retry-key');
      const retry = await post(app, CARDS.processorError, 'retry-key');

      expect(retry.status).toBe(502);
    });
  });

  it.each(['4000000000000002', '5555555555554444', '378282246310005'])(
    'rejects the Luhn-valid non-test card %s with 400 unsupported_card',
    async (number) => {
      const res = await post(app, number);

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('unsupported_card');
    },
  );

  it('still rejects a Luhn-invalid number with invalid_card', async () => {
    const res = await post(app, '4242424242424241');

    expect(res.body.error.code).toBe('invalid_card');
  });
});

describe('processing goes through the state machine', () => {
  it.each([
    ['4242424242424242', 'authorized'],
    ['4000000000009995', 'failed'],
    ['4000000000003220', 'requires_action'],
  ])('card %s moves the payment pending -> %s', async (number, to) => {
    const { createPaymentService } = require('../src/payments/service');
    const service = createPaymentService({ store: createPaymentStore() });
    const listener = jest.fn();
    service.onStatusChange(listener);

    service.createPayment('k', { amount: 100, currency: 'EUR', cardNumber: number });

    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener.mock.calls[0][0]).toMatchObject({ from: 'pending', to });
  });
});

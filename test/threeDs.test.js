const request = require('supertest');
const { createApp } = require('../src/app');
const { loadConfig } = require('../src/config');
const { systemScheduler } = require('../src/scheduler');

const THREE_DS_CARD = '4000000000003220';
const SUCCESS_CARD = '4242424242424242';
const DECLINED_CARD = '4000000000009995';
const TEN_MINUTES = 10 * 60 * 1000;
const START = Date.parse('2026-12-22T10:00:00.000Z');

function fakeTime() {
  let current = START;
  const timers = [];
  return {
    now: () => new Date(current),
    advance(ms) {
      current += ms;
    },
    timers,
    scheduler: {
      setTimeout(fn, ms) {
        const handle = { fn, ms, cleared: false, ran: false };
        timers.push(handle);
        return handle;
      },
      clearTimeout(handle) {
        handle.cleared = true;
      },
    },
    runDueTimers() {
      timers.filter((h) => !h.cleared && !h.ran).forEach((h) => {
        h.ran = true;
        h.fn();
      });
    },
  };
}

describe('3-D Secure', () => {
  let time;
  let app;

  beforeEach(() => {
    time = fakeTime();
    app = createApp({ now: time.now, scheduler: time.scheduler, config: loadConfig({}) });
  });

  function createPayment(card = THREE_DS_CARD, key = `key-${Math.random()}`) {
    return request(app).post('/payments').set('Idempotency-Key', key).send({ amount: 4200, currency: 'EUR', card: { number: card } });
  }

  function complete(id, body) {
    return request(app).post(`/payments/${id}/3ds`).send(body);
  }

  describe('starting a challenge', () => {
    it('returns requires_action with redirect_url and a 10-minute expiry', async () => {
      const res = await createPayment();

      expect(res.status).toBe(201);
      expect(res.body.status).toBe('requires_action');
      expect(res.body.redirect_url).toBe(`https://3ds.sandbox.invalid/challenge/${res.body.id}`);
      expect(res.body.three_ds).toEqual({
        status: 'pending',
        expires_at: new Date(START + TEN_MINUTES).toISOString(),
        completed_at: null,
      });
    });

    it('uses THREE_DS_REDIRECT_BASE_URL for the redirect_url', async () => {
      app = createApp({ config: loadConfig({ THREE_DS_REDIRECT_BASE_URL: 'https://bank.example/acs' }) });
      const res = await createPayment();

      expect(res.body.redirect_url).toBe(`https://bank.example/acs/${res.body.id}`);
    });

    it('schedules the expiry timer for 10 minutes', async () => {
      await createPayment();

      expect(time.timers).toHaveLength(1);
      expect(time.timers[0].ms).toBe(TEN_MINUTES);
    });

    it.each([SUCCESS_CARD, DECLINED_CARD])('sets no redirect_url or three_ds for card %s', async (card) => {
      const res = await createPayment(card);

      expect(res.body.redirect_url).toBeNull();
      expect(res.body.three_ds).toBeNull();
      expect(time.timers).toHaveLength(0);
    });
  });

  describe('POST /payments/:id/3ds', () => {
    it('moves the payment to authorized on result=success', async () => {
      const created = await createPayment();
      time.advance(60 * 1000);
      const res = await complete(created.body.id, { result: 'success' });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        id: created.body.id,
        status: 'authorized',
        failure_code: null,
        three_ds: { status: 'succeeded', completed_at: new Date(START + 60 * 1000).toISOString() },
      });
      expect((await request(app).get(`/payments/${created.body.id}`)).body.status).toBe('authorized');
    });

    it('moves the payment to failed with three_ds_failed on result=fail', async () => {
      const created = await createPayment();
      const res = await complete(created.body.id, { result: 'fail' });

      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ status: 'failed', failure_code: 'three_ds_failed', three_ds: { status: 'failed' } });
    });

    it('cancels the expiry timer once completed', async () => {
      const created = await createPayment();
      await complete(created.body.id, { result: 'success' });

      expect(time.timers[0].cleared).toBe(true);
    });

    it.each([
      ['success', 'success'],
      ['success', 'fail'],
      ['fail', 'success'],
      ['fail', 'fail'],
    ])('returns 409 three_ds_already_completed when completed with %s and then %s', async (first, second) => {
      const created = await createPayment();
      await complete(created.body.id, { result: first });
      const before = (await request(app).get(`/payments/${created.body.id}`)).body;
      const res = await complete(created.body.id, { result: second });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('three_ds_already_completed');
      expect((await request(app).get(`/payments/${created.body.id}`)).body).toEqual(before);
    });

    it('lets only one of two concurrent completions succeed', async () => {
      const created = await createPayment();
      const results = await Promise.all([
        complete(created.body.id, { result: 'success' }),
        complete(created.body.id, { result: 'fail' }),
      ]);

      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    });

    it.each([
      ['missing result', {}],
      ['uppercase result', { result: 'SUCCESS' }],
      ['unknown result', { result: 'maybe' }],
      ['non-string result', { result: true }],
      ['array body', ['success']],
    ])('returns 400 invalid_3ds_result for %s', async (_label, body) => {
      const created = await createPayment();
      const res = await complete(created.body.id, body);

      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('invalid_3ds_result');
    });

    it('returns 404 payment_not_found for an unknown payment', async () => {
      const res = await complete('pay_missing', { result: 'success' });

      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('payment_not_found');
    });

    it.each([SUCCESS_CARD, DECLINED_CARD])('returns 409 three_ds_not_required for card %s', async (card) => {
      const created = await createPayment(card);
      const res = await complete(created.body.id, { result: 'success' });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('three_ds_not_required');
    });
  });

  describe('expiry', () => {
    it('fails the payment with three_ds_expired when the timer fires after 10 minutes', async () => {
      const created = await createPayment();
      time.advance(TEN_MINUTES);
      time.runDueTimers();
      const res = await request(app).get(`/payments/${created.body.id}`);

      expect(res.body).toMatchObject({ status: 'failed', failure_code: 'three_ds_expired', three_ds: { status: 'expired', completed_at: null } });
    });

    it('fails the payment when the timer fires, even if the clock reads slightly early', async () => {
      const created = await createPayment();
      time.advance(TEN_MINUTES - 5);
      time.runDueTimers();

      expect((await request(app).get(`/payments/${created.body.id}`)).body.status).toBe('failed');
    });

    it('fails the payment on access after 10 minutes even if the timer has not fired', async () => {
      const created = await createPayment();
      time.advance(TEN_MINUTES);
      const res = await request(app).get(`/payments/${created.body.id}`);

      expect(res.body.status).toBe('failed');
      expect(res.body.failure_code).toBe('three_ds_expired');
    });

    it('still accepts a result just before the 10 minutes are up', async () => {
      const created = await createPayment();
      time.advance(TEN_MINUTES - 1);
      const res = await complete(created.body.id, { result: 'success' });

      expect(res.status).toBe(200);
      expect(res.body.status).toBe('authorized');
    });

    it('returns 409 three_ds_expired when completing an expired challenge', async () => {
      const created = await createPayment();
      time.advance(TEN_MINUTES);
      time.runDueTimers();
      const res = await complete(created.body.id, { result: 'success' });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('three_ds_expired');
    });

    it('returns 409 three_ds_expired when completing after 10 minutes without the timer', async () => {
      const created = await createPayment();
      time.advance(TEN_MINUTES + 1);
      const res = await complete(created.body.id, { result: 'success' });

      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('three_ds_expired');
    });

    it('does not change a completed payment when its old timer fires', async () => {
      const created = await createPayment();
      await complete(created.body.id, { result: 'success' });
      time.advance(TEN_MINUTES);
      time.timers[0].fn();

      expect((await request(app).get(`/payments/${created.body.id}`)).body.status).toBe('authorized');
    });

    it('replays an expired payment in its current state', async () => {
      const key = 'expiring-key';
      await createPayment(THREE_DS_CARD, key);
      time.advance(TEN_MINUTES);
      const replay = await createPayment(THREE_DS_CARD, key);

      expect(replay.status).toBe(201);
      expect(replay.body.status).toBe('failed');
    });
  });
});

describe('systemScheduler', () => {
  it('creates timers that do not keep the process alive', () => {
    const timer = systemScheduler.setTimeout(() => {}, TEN_MINUTES);

    expect(timer.hasRef()).toBe(false);
    systemScheduler.clearTimeout(timer);
  });
});

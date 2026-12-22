const http = require('node:http');
const crypto = require('node:crypto');
const request = require('supertest');
const { createApp } = require('../src/app');
const { loadConfig } = require('../src/config');
const { createWebhookDispatcher, DEFAULT_RETRY_DELAYS_MS } = require('../src/webhooks');

const SECRET = 'whsec_test_secret';
const CARDS = { success: '4242424242424242', declined: '4000000000009995', threeDs: '4000000000003220' };

// A real HTTP server that records every delivery and answers with scripted status codes.
function startReceiver(statuses = []) {
  const deliveries = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const rawBody = Buffer.concat(chunks).toString('utf8');
      deliveries.push({ headers: req.headers, rawBody, body: JSON.parse(rawBody), at: Date.now() });
      const status = statuses.length > 0 ? statuses.shift() : 200;
      res.writeHead(status, status >= 300 && status < 400 ? { Location: 'http://example.invalid/' } : {});
      res.end();
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        url: `http://127.0.0.1:${port}/hooks`,
        deliveries,
        close: () => new Promise((r) => server.close(r)),
      });
    });
  });
}

function verify(rawBody, header, secret = SECRET) {
  const expected = `sha256=${crypto.createHmac('sha256', secret).update(rawBody).digest('hex')}`;
  return header.length === expected.length && crypto.timingSafeEqual(Buffer.from(header), Buffer.from(expected));
}

let keyCounter = 0;
function create(app, card = CARDS.success) {
  keyCounter += 1;
  return request(app)
    .post('/payments')
    .set('Idempotency-Key', `wh-${keyCounter}`)
    .send({ amount: 5000, currency: 'GBP', card: { number: card } });
}

describe('webhooks', () => {
  let receiver;
  let sleeps;

  function appWith(statuses = [], options = {}) {
    return startReceiver(statuses).then((r) => {
      receiver = r;
      const app = createApp({
        config: loadConfig({ WEBHOOK_URL: r.url, WEBHOOK_SECRET: SECRET }),
        webhookOptions: {
          retryDelaysMs: [10, 20, 40],
          sleep: (ms) => {
            sleeps.push(ms);
            return new Promise((resolve) => setTimeout(resolve, ms));
          },
          logger: { warn: () => {} },
          ...options,
        },
      });
      return app;
    });
  }

  beforeEach(() => {
    sleeps = [];
  });

  afterEach(async () => {
    if (receiver) await receiver.close();
    receiver = undefined;
  });

  describe('delivery', () => {
    it('sends a signed payment.status_changed event for each status change', async () => {
      const app = await appWith();
      const created = await create(app);
      await request(app).post(`/payments/${created.body.id}/capture`).send({ amount: 100 });
      await app.locals.webhooks.idle();

      expect(receiver.deliveries).toHaveLength(2);
      const [first, second] = receiver.deliveries;
      expect(first.body).toMatchObject({
        id: expect.stringMatching(/^evt_/),
        type: 'payment.status_changed',
        created_at: expect.any(String),
        data: { previous_status: 'pending', status: 'authorized', payment: { id: created.body.id, status: 'authorized' } },
      });
      expect(second.body.data).toMatchObject({ previous_status: 'authorized', status: 'captured', payment: { captured_amount: 100 } });
    });

    it('signs the raw body with HMAC-SHA256 in the X-Webhook-Signature header', async () => {
      const app = await appWith();
      await create(app);
      await app.locals.webhooks.idle();

      const [delivery] = receiver.deliveries;
      expect(delivery.headers['content-type']).toBe('application/json');
      expect(delivery.headers['x-webhook-signature']).toMatch(/^sha256=[0-9a-f]{64}$/);
      expect(verify(delivery.rawBody, delivery.headers['x-webhook-signature'])).toBe(true);
      expect(verify(delivery.rawBody, delivery.headers['x-webhook-signature'], 'wrong-secret')).toBe(false);
      expect(delivery.headers['x-webhook-id']).toBe(delivery.body.id);
    });

    it('signature no longer matches if the body is tampered with', async () => {
      const app = await appWith();
      await create(app);
      await app.locals.webhooks.idle();

      const [delivery] = receiver.deliveries;
      const tampered = delivery.rawBody.replace('"amount":5000', '"amount":1');
      expect(verify(tampered, delivery.headers['x-webhook-signature'])).toBe(false);
    });

    it.each([
      ['declined', CARDS.declined, [['pending', 'failed']]],
      ['3-D Secure', CARDS.threeDs, [['pending', 'requires_action']]],
    ])('sends an event for the %s card', async (_label, card, expected) => {
      const app = await appWith();
      await create(app, card);
      await app.locals.webhooks.idle();

      expect(receiver.deliveries.map((d) => [d.body.data.previous_status, d.body.data.status])).toEqual(expected);
    });

    it('delivers 3-D Secure and void changes in order', async () => {
      const app = await appWith();
      const created = await create(app, CARDS.threeDs);
      await request(app).post(`/payments/${created.body.id}/3ds`).send({ result: 'success' });
      await request(app).post(`/payments/${created.body.id}/void`);
      await app.locals.webhooks.idle();

      expect(receiver.deliveries.map((d) => d.body.data.status)).toEqual(['requires_action', 'authorized', 'voided']);
    });

    it('sends no event when a request is rejected', async () => {
      const app = await appWith();
      const created = await create(app);
      await app.locals.webhooks.idle();
      await request(app).post(`/payments/${created.body.id}/3ds`).send({ result: 'success' });
      await request(app).post(`/payments/${created.body.id}/capture`).send({ amount: 999999 });
      await app.locals.webhooks.idle();

      expect(receiver.deliveries).toHaveLength(1);
    });

    it('includes only the last 4 card digits in the event', async () => {
      const app = await appWith();
      await create(app);
      await app.locals.webhooks.idle();

      expect(receiver.deliveries[0].rawBody).not.toContain(CARDS.success);
      expect(receiver.deliveries[0].body.data.payment.card).toEqual({ last4: '4242' });
    });

    it('sends a snapshot of the payment at the time of the change', async () => {
      const app = await appWith([500]);
      const created = await create(app);
      await request(app).post(`/payments/${created.body.id}/capture`);
      await app.locals.webhooks.idle();

      // The first event is retried after the capture happened but still shows "authorized".
      const authorizedEvents = receiver.deliveries.filter((d) => d.body.data.status === 'authorized');
      expect(authorizedEvents.every((d) => d.body.data.payment.status === 'authorized')).toBe(true);
    });
  });

  describe('retries', () => {
    it('retries non-2xx responses until one succeeds', async () => {
      const app = await appWith([500, 503]);
      await create(app);
      await app.locals.webhooks.idle();

      expect(receiver.deliveries).toHaveLength(3);
      expect(new Set(receiver.deliveries.map((d) => d.body.id)).size).toBe(1);
      expect(sleeps).toEqual([10, 20]);
    });

    it('retries 3 times with increasing delays, then gives up', async () => {
      const warn = jest.fn();
      const app = await appWith([500, 500, 500, 500, 500], { logger: { warn } });
      await create(app);
      await app.locals.webhooks.idle();

      expect(receiver.deliveries).toHaveLength(4);
      expect(sleeps).toEqual([10, 20, 40]);
      const gaps = receiver.deliveries.slice(1).map((d, i) => d.at - receiver.deliveries[i].at);
      expect(gaps[0]).toBeGreaterThanOrEqual(9);
      expect(gaps[1]).toBeGreaterThanOrEqual(19);
      expect(gaps[2]).toBeGreaterThanOrEqual(39);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(warn.mock.calls[0][0]).toContain('not delivered after 4 attempts');
    });

    it.each([301, 400, 404, 410])('treats HTTP %s as a failed delivery', async (status) => {
      const app = await appWith([status]);
      await create(app);
      await app.locals.webhooks.idle();

      expect(receiver.deliveries).toHaveLength(2);
    });

    it('does not deliver again after a success', async () => {
      const app = await appWith([200, 500, 500]);
      await create(app);
      await app.locals.webhooks.idle();
      await new Promise((r) => setTimeout(r, 120));

      expect(receiver.deliveries).toHaveLength(1);
      expect(sleeps).toEqual([]);
    });

    it('does not deliver again after a success that followed retries', async () => {
      const app = await appWith([500, 204]);
      await create(app);
      await app.locals.webhooks.idle();
      await new Promise((r) => setTimeout(r, 120));

      expect(receiver.deliveries).toHaveLength(2);
    });

    it('keeps events for the same payment in order while retrying', async () => {
      const app = await appWith([500, 500]);
      const created = await create(app);
      await request(app).post(`/payments/${created.body.id}/capture`);
      await app.locals.webhooks.idle();

      const statuses = receiver.deliveries.map((d) => d.body.data.status);
      expect(statuses).toEqual(['authorized', 'authorized', 'authorized', 'captured']);
    });
  });

  describe('dispatcher', () => {
    const event = { id: 'evt_1', type: 'payment.status_changed', data: {} };

    function okResponse(status = 200) {
      return { status, body: null };
    }

    it('retries network errors and timeouts', async () => {
      const fetchImpl = jest
        .fn()
        .mockRejectedValueOnce(new TypeError('fetch failed'))
        .mockRejectedValueOnce(Object.assign(new Error('timeout'), { name: 'TimeoutError' }))
        .mockResolvedValueOnce(okResponse());
      const dispatcher = createWebhookDispatcher({ url: 'http://x.invalid', secret: SECRET, fetchImpl, sleep: async () => {} });
      dispatcher.send(event, 'p1');
      await dispatcher.idle();

      expect(fetchImpl).toHaveBeenCalledTimes(3);
    });

    it('does not follow redirects and sets a request timeout', async () => {
      const fetchImpl = jest.fn().mockResolvedValue(okResponse());
      const dispatcher = createWebhookDispatcher({ url: 'http://x.invalid', secret: SECRET, fetchImpl });
      dispatcher.send(event, 'p1');
      await dispatcher.idle();

      const [, init] = fetchImpl.mock.calls[0];
      expect(init.redirect).toBe('manual');
      expect(init.signal).toBeInstanceOf(AbortSignal);
    });

    it('never sends the same event twice', async () => {
      const fetchImpl = jest.fn().mockResolvedValue(okResponse());
      const dispatcher = createWebhookDispatcher({ url: 'http://x.invalid', secret: SECRET, fetchImpl });
      dispatcher.send(event, 'p1');
      dispatcher.send(event, 'p1');
      await dispatcher.idle();

      expect(fetchImpl).toHaveBeenCalledTimes(1);
    });

    it('sends nothing when no URL is configured', async () => {
      const fetchImpl = jest.fn();
      const dispatcher = createWebhookDispatcher({ url: null, secret: null, fetchImpl });
      dispatcher.send(event, 'p1');
      await dispatcher.idle();

      expect(dispatcher.enabled).toBe(false);
      expect(fetchImpl).not.toHaveBeenCalled();
    });

    it('defaults to retry delays of 1s, 2s and 4s', () => {
      expect(DEFAULT_RETRY_DELAYS_MS).toEqual([1000, 2000, 4000]);
    });

    it('sends nothing from the app when WEBHOOK_URL is unset', async () => {
      const fetchImpl = jest.fn();
      const app = createApp({ config: loadConfig({}), webhookOptions: { fetchImpl } });
      await create(app);
      await app.locals.webhooks.idle();

      expect(fetchImpl).not.toHaveBeenCalled();
    });
  });

  describe('configuration', () => {
    it('requires WEBHOOK_SECRET when WEBHOOK_URL is set', () => {
      expect(() => loadConfig({ WEBHOOK_URL: 'http://localhost:4000/hooks' })).toThrow('WEBHOOK_SECRET is required');
    });

    it('rejects an invalid WEBHOOK_URL', () => {
      expect(() => loadConfig({ WEBHOOK_URL: 'not a url', WEBHOOK_SECRET: 's' })).toThrow('WEBHOOK_URL is not a valid URL');
    });

    it('reads WEBHOOK_URL and WEBHOOK_SECRET', () => {
      expect(loadConfig({ WEBHOOK_URL: 'http://localhost:4000/hooks', WEBHOOK_SECRET: 's' })).toMatchObject({
        webhookUrl: 'http://localhost:4000/hooks',
        webhookSecret: 's',
      });
    });
  });
});

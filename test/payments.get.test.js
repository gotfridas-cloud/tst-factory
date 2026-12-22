const request = require('supertest');
const { createApp } = require('../src/app');

const CARD = '4242424242424242';
const VALID_BODY = { amount: 2500, currency: 'GBP', card: { number: CARD } };

function create(app, key = 'get-key') {
  return request(app).post('/payments').set('Idempotency-Key', key).send(VALID_BODY);
}

describe('GET /payments/:id', () => {
  let app;

  beforeEach(() => {
    app = createApp({ now: () => new Date('2026-12-22T10:00:00.000Z') });
  });

  it('returns 200 with the full payment', async () => {
    const created = await create(app);
    const res = await request(app).get(`/payments/${created.body.id}`);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      id: created.body.id,
      status: 'authorized',
      amount: 2500,
      currency: 'GBP',
      card: { last4: '4242' },
      captured_amount: null,
      failure_code: null,
      redirect_url: null,
      three_ds: null,
      created_at: '2026-12-22T10:00:00.000Z',
      updated_at: '2026-12-22T10:00:00.000Z',
    });
  });

  it('returns each payment by its own id', async () => {
    const a = await create(app, 'key-a');
    const b = await request(app)
      .post('/payments')
      .set('Idempotency-Key', 'key-b')
      .send({ ...VALID_BODY, amount: 1 });

    expect((await request(app).get(`/payments/${a.body.id}`)).body.amount).toBe(2500);
    expect((await request(app).get(`/payments/${b.body.id}`)).body.amount).toBe(1);
  });

  it('returns 404 with payment_not_found for an unknown id', async () => {
    const res = await request(app).get('/payments/pay_does-not-exist');

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      error: { code: 'payment_not_found', message: expect.any(String) },
    });
  });

  it('returns 404 for an id from another app instance', async () => {
    const created = await create(app);
    const res = await request(createApp()).get(`/payments/${created.body.id}`);

    expect(res.status).toBe(404);
  });

  it('never returns more than the last 4 card digits', async () => {
    const created = await create(app);
    const res = await request(app).get(`/payments/${created.body.id}`);

    expect(res.text).not.toContain(CARD);
    expect(res.text).not.toContain(CARD.slice(0, 12));
    expect(res.body.card).toEqual({ last4: '4242' });
  });
});

describe('card number logging', () => {
  const methods = ['log', 'info', 'warn', 'error', 'debug'];
  let spies;

  beforeEach(() => {
    spies = methods.map((m) => jest.spyOn(console, m).mockImplementation(() => {}));
  });

  afterEach(() => {
    spies.forEach((s) => s.mockRestore());
  });

  it('never writes the full card number to the console', async () => {
    const app = createApp();
    const created = await create(app);
    await create(app);
    await request(app).post('/payments').set('Idempotency-Key', 'get-key').send({ ...VALID_BODY, amount: 1 });
    await request(app).post('/payments').set('Idempotency-Key', 'bad').send({ ...VALID_BODY, amount: 0 });
    await request(app).get(`/payments/${created.body.id}`);
    await request(app).get('/payments/unknown');

    const logged = spies.flatMap((s) => s.mock.calls).map((args) => args.map(String).join(' ')).join('\n');
    expect(logged).not.toContain(CARD);
  });
});

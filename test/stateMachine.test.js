const { ApiError } = require('../src/errors');
const { STATUSES, canTransition, assertTransition } = require('../src/payments/stateMachine');
const { createPaymentService } = require('../src/payments/service');
const { createPaymentStore } = require('../src/payments/store');

const ALLOWED = [
  ['pending', 'authorized'],
  ['authorized', 'captured'],
  ['pending', 'failed'],
  ['authorized', 'voided'],
  ['pending', 'requires_action'],
  ['requires_action', 'authorized'],
  ['requires_action', 'failed'],
];

const isAllowed = (from, to) => ALLOWED.some(([f, t]) => f === from && t === to);
const ALL_PAIRS = STATUSES.flatMap((from) => STATUSES.map((to) => [from, to]));
const DISALLOWED = ALL_PAIRS.filter(([from, to]) => !isAllowed(from, to));

const INPUT = { amount: 1000, currency: 'EUR' };

// Puts a fresh payment into `status` by walking the allowed path to it.
const PATH_TO = {
  pending: [],
  requires_action: ['requires_action'],
  authorized: ['authorized'],
  captured: ['authorized', 'captured'],
  failed: ['failed'],
  voided: ['authorized', 'voided'],
};

function paymentIn(status) {
  let clock = 0;
  const store = createPaymentStore();
  const service = createPaymentService({
    store,
    now: () => new Date(Date.UTC(2026, 11, 22, 10, 0, clock++)),
  });
  // Seeded directly so the test card's processing outcome doesn't pick the starting status.
  const payment = store.save({
    id: `pay_${status}`,
    status: 'pending',
    amount: INPUT.amount,
    currency: INPUT.currency,
    card: { last4: '4242' },
    failure_code: null,
    created_at: new Date(Date.UTC(2026, 11, 22, 9)).toISOString(),
    updated_at: new Date(Date.UTC(2026, 11, 22, 9)).toISOString(),
  });
  for (const step of PATH_TO[status]) service.transition(payment.id, step);
  return { service, payment };
}

describe('payment state machine', () => {
  it('covers all 36 status pairs: 7 allowed, 29 disallowed', () => {
    expect(STATUSES).toHaveLength(6);
    expect(ALL_PAIRS).toHaveLength(36);
    expect(DISALLOWED).toHaveLength(29);
  });

  describe.each(ALLOWED)('allowed: %s -> %s', (from, to) => {
    it('is allowed by canTransition', () => {
      expect(canTransition(from, to)).toBe(true);
      expect(() => assertTransition(from, to)).not.toThrow();
    });

    it('updates the payment status and updated_at through the service', () => {
      const { service, payment } = paymentIn(from);
      const before = payment.updated_at;
      const updated = service.transition(payment.id, to);

      expect(updated.status).toBe(to);
      expect(service.getPayment(payment.id).status).toBe(to);
      expect(updated.updated_at > before).toBe(true);
    });

    it('notifies status-change listeners', () => {
      const { service, payment } = paymentIn(from);
      const listener = jest.fn();
      service.onStatusChange(listener);
      service.transition(payment.id, to);

      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener).toHaveBeenCalledWith({ payment: expect.objectContaining({ id: payment.id, status: to }), from, to });
    });
  });

  describe.each(DISALLOWED)('disallowed: %s -> %s', (from, to) => {
    it('is rejected by canTransition', () => {
      expect(canTransition(from, to)).toBe(false);
    });

    it('throws 409 invalid_state_transition and leaves the payment unchanged', () => {
      const { service, payment } = paymentIn(from);
      const snapshot = { ...payment };
      const listener = jest.fn();
      service.onStatusChange(listener);

      let error;
      try {
        service.transition(payment.id, to);
      } catch (e) {
        error = e;
      }

      expect(error).toBeInstanceOf(ApiError);
      expect(error.status).toBe(409);
      expect(error.code).toBe('invalid_state_transition');
      expect(error.message).toBe(`A payment cannot move from ${from} to ${to}.`);
      expect(service.getPayment(payment.id)).toEqual(snapshot);
      expect(listener).not.toHaveBeenCalled();
    });
  });

  it.each([
    ['pending', 'refunded'],
    ['unknown', 'authorized'],
    ['toString', 'authorized'],
  ])('rejects unknown statuses (%s -> %s) with 409', (from, to) => {
    expect(canTransition(from, to)).toBe(false);
    expect(() => assertTransition(from, to)).toThrow(
      expect.objectContaining({ status: 409, code: 'invalid_state_transition' }),
    );
  });

  it('returns 404 payment_not_found when transitioning an unknown payment', () => {
    const service = createPaymentService({ store: createPaymentStore() });

    expect(() => service.transition('pay_missing', 'authorized')).toThrow(
      expect.objectContaining({ status: 404, code: 'payment_not_found' }),
    );
  });
});

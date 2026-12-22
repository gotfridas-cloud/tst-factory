const crypto = require('node:crypto');
const { ApiError } = require('../errors');
const { assertTransition } = require('./stateMachine');
const { lookupTestCard } = require('./processor');

// The fingerprint lets a retried request be compared with the original without keeping the
// full card number anywhere in memory.
function fingerprint({ amount, currency, cardNumber }) {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify([amount, currency, cardNumber]))
    .digest('hex');
}

function createPaymentService({ store, now = () => new Date() }) {
  const statusListeners = [];

  function onStatusChange(listener) {
    statusListeners.push(listener);
  }

  function createPayment(idempotencyKey, input) {
    const requestHash = fingerprint(input);
    const existing = store.getIdempotencyRecord(idempotencyKey);
    if (existing) {
      if (existing.requestHash !== requestHash) {
        throw new ApiError(
          422,
          'idempotency_key_reused',
          'This Idempotency-Key was already used with a different request body.',
        );
      }
      return { payment: store.get(existing.paymentId), replayed: true };
    }

    const card = lookupTestCard(input.cardNumber);
    if (card.outcome === 'processor_error') {
      // Nothing is stored, so the client can retry with the same Idempotency-Key.
      throw new ApiError(
        502,
        'processor_unavailable',
        'The payment processor is unavailable. Retry the request later.',
      );
    }

    const timestamp = now().toISOString();
    const payment = {
      id: `pay_${crypto.randomUUID()}`,
      status: 'pending',
      amount: input.amount,
      currency: input.currency,
      card: { last4: input.cardNumber.slice(-4) },
      failure_code: null,
      created_at: timestamp,
      updated_at: timestamp,
    };
    store.save(payment);
    store.saveIdempotencyRecord(idempotencyKey, { requestHash, paymentId: payment.id });

    if (card.outcome === 'succeeded') {
      transition(payment.id, 'authorized');
    } else if (card.outcome === 'declined') {
      transition(payment.id, 'failed', { failure_code: card.declineCode });
    } else if (card.outcome === 'requires_3ds') {
      transition(payment.id, 'requires_action');
    }

    return { payment, replayed: false };
  }

  function getPayment(id) {
    const payment = store.get(id);
    if (!payment) {
      throw new ApiError(404, 'payment_not_found', `No payment exists with id ${id}.`);
    }
    return payment;
  }

  // The status check and the update run without yielding to the event loop, so two
  // requests can never both pass the check for the same payment.
  function transition(id, to, changes = {}) {
    const payment = getPayment(id);
    const from = payment.status;
    assertTransition(from, to);
    Object.assign(payment, changes, { status: to, updated_at: now().toISOString() });
    for (const listener of statusListeners) listener({ payment, from, to });
    return payment;
  }

  return { createPayment, getPayment, transition, onStatusChange };
}

module.exports = { createPaymentService };

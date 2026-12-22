const crypto = require('node:crypto');
const { ApiError } = require('../errors');

// The fingerprint lets a retried request be compared with the original without keeping the
// full card number anywhere in memory.
function fingerprint({ amount, currency, cardNumber }) {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify([amount, currency, cardNumber]))
    .digest('hex');
}

function createPaymentService({ store, now = () => new Date() }) {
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

    const payment = {
      id: `pay_${crypto.randomUUID()}`,
      status: 'pending',
      amount: input.amount,
      currency: input.currency,
      card: { last4: input.cardNumber.slice(-4) },
      created_at: now().toISOString(),
    };
    store.save(payment);
    store.saveIdempotencyRecord(idempotencyKey, { requestHash, paymentId: payment.id });
    return { payment, replayed: false };
  }

  function getPayment(id) {
    const payment = store.get(id);
    if (!payment) {
      throw new ApiError(404, 'payment_not_found', `No payment exists with id ${id}.`);
    }
    return payment;
  }

  return { createPayment, getPayment };
}

module.exports = { createPaymentService };

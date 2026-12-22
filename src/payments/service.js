const crypto = require('node:crypto');
const { ApiError } = require('../errors');
const { assertTransition, canTransition } = require('./stateMachine');
const { lookupTestCard } = require('./processor');
const { systemScheduler } = require('../scheduler');

const THREE_DS_TIMEOUT_MS = 10 * 60 * 1000;

// The fingerprint lets a retried request be compared with the original without keeping the
// full card number anywhere in memory.
function fingerprint({ amount, currency, cardNumber }) {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify([amount, currency, cardNumber]))
    .digest('hex');
}

function createPaymentService({
  store,
  now = () => new Date(),
  scheduler = systemScheduler,
  threeDsRedirectBaseUrl = 'https://3ds.sandbox.invalid/challenge',
}) {
  const statusListeners = [];
  const challengeTimers = new Map();

  function onStatusChange(listener) {
    statusListeners.push(listener);
  }

  function applyTransition(payment, to, changes = {}) {
    const from = payment.status;
    assertTransition(from, to);
    Object.assign(payment, changes, { status: to, updated_at: now().toISOString() });
    for (const listener of statusListeners) listener({ payment, from, to });
    return payment;
  }

  function expireChallengeIfDue(payment, { force = false } = {}) {
    const challenge = payment.three_ds;
    if (!challenge || challenge.status !== 'pending') return;
    if (!force && now().getTime() < Date.parse(challenge.expires_at)) return;

    clearChallengeTimer(payment.id);
    applyTransition(payment, 'failed', {
      failure_code: 'three_ds_expired',
      three_ds: { ...challenge, status: 'expired' },
    });
  }

  function clearChallengeTimer(id) {
    const timer = challengeTimers.get(id);
    if (timer !== undefined) {
      scheduler.clearTimeout(timer);
      challengeTimers.delete(id);
    }
  }

  function findPayment(id) {
    const payment = store.get(id);
    if (!payment) {
      throw new ApiError(404, 'payment_not_found', `No payment exists with id ${id}.`);
    }
    // Expiry is also checked on access so the status is right even if the timer fires late.
    expireChallengeIfDue(payment);
    return payment;
  }

  function startChallenge(payment) {
    const expiresAt = new Date(now().getTime() + THREE_DS_TIMEOUT_MS);
    applyTransition(payment, 'requires_action', {
      redirect_url: `${threeDsRedirectBaseUrl}/${payment.id}`,
      three_ds: { status: 'pending', expires_at: expiresAt.toISOString(), completed_at: null },
    });
    const timer = scheduler.setTimeout(() => {
      challengeTimers.delete(payment.id);
      expireChallengeIfDue(payment, { force: true });
    }, THREE_DS_TIMEOUT_MS);
    challengeTimers.set(payment.id, timer);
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
      return { payment: findPayment(existing.paymentId), replayed: true };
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
      captured_amount: null,
      failure_code: null,
      redirect_url: null,
      three_ds: null,
      created_at: timestamp,
      updated_at: timestamp,
    };
    store.save(payment);
    store.saveIdempotencyRecord(idempotencyKey, { requestHash, paymentId: payment.id });

    if (card.outcome === 'succeeded') {
      applyTransition(payment, 'authorized');
    } else if (card.outcome === 'declined') {
      applyTransition(payment, 'failed', { failure_code: card.declineCode });
    } else if (card.outcome === 'requires_3ds') {
      startChallenge(payment);
    }

    return { payment, replayed: false };
  }

  function getPayment(id) {
    return findPayment(id);
  }

  // The status check and the update run without yielding to the event loop, so two
  // requests can never both pass the check for the same payment.
  function transition(id, to, changes = {}) {
    return applyTransition(findPayment(id), to, changes);
  }

  function completeThreeDs(id, result) {
    const payment = findPayment(id);
    const challenge = payment.three_ds;
    if (!challenge) {
      throw new ApiError(409, 'three_ds_not_required', 'This payment does not require 3-D Secure.');
    }
    if (challenge.status === 'expired') {
      throw new ApiError(409, 'three_ds_expired', 'The 3-D Secure challenge expired and the payment failed.');
    }
    if (challenge.status !== 'pending') {
      throw new ApiError(409, 'three_ds_already_completed', 'The 3-D Secure challenge was already completed.');
    }

    clearChallengeTimer(id);
    const completed = { ...challenge, completed_at: now().toISOString() };
    if (result === 'success') {
      return applyTransition(payment, 'authorized', { three_ds: { ...completed, status: 'succeeded' } });
    }
    return applyTransition(payment, 'failed', {
      failure_code: 'three_ds_failed',
      three_ds: { ...completed, status: 'failed' },
    });
  }

  // Everything from the status check to the update is synchronous, so concurrent capture
  // requests are applied one at a time and only the first can succeed.
  function capturePayment(id, amount) {
    const payment = findPayment(id);
    if (payment.status === 'captured') {
      throw new ApiError(409, 'payment_already_captured', 'This payment has already been captured.');
    }
    if (!canTransition(payment.status, 'captured')) {
      throw new ApiError(
        409,
        'invalid_state_transition',
        `Only authorized payments can be captured. This payment is ${payment.status}.`,
      );
    }
    const captureAmount = amount === undefined ? payment.amount : amount;
    if (captureAmount > payment.amount) {
      throw new ApiError(
        400,
        'amount_exceeds_authorized',
        `The capture amount (${captureAmount}) is more than the authorized amount (${payment.amount}).`,
      );
    }
    return applyTransition(payment, 'captured', { captured_amount: captureAmount });
  }

  function voidPayment(id) {
    const payment = findPayment(id);
    if (!canTransition(payment.status, 'voided')) {
      throw new ApiError(
        409,
        'invalid_state_transition',
        `Only authorized payments can be voided. This payment is ${payment.status}.`,
      );
    }
    return applyTransition(payment, 'voided');
  }

  return {
    createPayment,
    getPayment,
    transition,
    completeThreeDs,
    capturePayment,
    voidPayment,
    onStatusChange,
  };
}

module.exports = { createPaymentService, THREE_DS_TIMEOUT_MS };

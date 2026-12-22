const { ApiError } = require('../errors');
const { isLuhnValid } = require('./luhn');
const { lookupTestCard } = require('./processor');

const CURRENCIES = ['EUR', 'USD', 'GBP'];
const MAX_IDEMPOTENCY_KEY_LENGTH = 255;

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function validateIdempotencyKey(key) {
  if (key === undefined || key.trim() === '') {
    throw new ApiError(400, 'idempotency_key_missing', 'The Idempotency-Key header is required.');
  }
  if (key.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
    throw new ApiError(
      400,
      'idempotency_key_invalid',
      `The Idempotency-Key header must be at most ${MAX_IDEMPOTENCY_KEY_LENGTH} characters.`,
    );
  }
  return key;
}

function validateCreatePayment(body) {
  if (!isPlainObject(body)) {
    throw new ApiError(400, 'invalid_request', 'The request body must be a JSON object.');
  }

  const { amount, currency, card } = body;

  // Amounts are integer minor units; isSafeInteger rejects fractions, strings and values
  // too large to represent exactly.
  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new ApiError(400, 'invalid_amount', 'amount must be a positive integer in minor units.');
  }

  if (!CURRENCIES.includes(currency)) {
    throw new ApiError(400, 'invalid_currency', `currency must be one of ${CURRENCIES.join(', ')}.`);
  }

  if (!isPlainObject(card) || typeof card.number !== 'string') {
    throw new ApiError(400, 'invalid_card', 'card.number must be a string of digits.');
  }
  if (!/^\d{12,19}$/.test(card.number) || !isLuhnValid(card.number)) {
    throw new ApiError(400, 'invalid_card', 'card.number must be a valid card number of 12 to 19 digits.');
  }

  if (!lookupTestCard(card.number)) {
    throw new ApiError(
      400,
      'unsupported_card',
      'card.number is not a sandbox test card. See the README for the supported test cards.',
    );
  }

  return { amount, currency, cardNumber: card.number };
}

function validateThreeDsResult(body) {
  if (!isPlainObject(body) || !['success', 'fail'].includes(body.result)) {
    throw new ApiError(400, 'invalid_3ds_result', 'result must be "success" or "fail".');
  }
  return body.result;
}

function validateCaptureBody(body) {
  if (body === undefined) return { amount: undefined };
  if (!isPlainObject(body)) {
    throw new ApiError(400, 'invalid_request', 'The request body must be a JSON object.');
  }
  const { amount } = body;
  if (amount !== undefined && (!Number.isSafeInteger(amount) || amount <= 0)) {
    throw new ApiError(400, 'invalid_amount', 'amount must be a positive integer in minor units.');
  }
  return { amount };
}

module.exports = {
  CURRENCIES,
  validateIdempotencyKey,
  validateCreatePayment,
  validateThreeDsResult,
  validateCaptureBody,
};

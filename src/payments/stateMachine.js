const { ApiError } = require('../errors');

const STATUSES = ['pending', 'requires_action', 'authorized', 'captured', 'failed', 'voided'];

const TRANSITIONS = {
  pending: ['authorized', 'failed', 'requires_action'],
  requires_action: ['authorized', 'failed'],
  authorized: ['captured', 'voided'],
  captured: [],
  failed: [],
  voided: [],
};

function canTransition(from, to) {
  return Object.hasOwn(TRANSITIONS, from) && TRANSITIONS[from].includes(to);
}

function assertTransition(from, to) {
  if (!canTransition(from, to)) {
    throw new ApiError(
      409,
      'invalid_state_transition',
      `A payment cannot move from ${from} to ${to}.`,
    );
  }
}

module.exports = { STATUSES, TRANSITIONS, canTransition, assertTransition };

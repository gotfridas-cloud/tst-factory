const TEST_CARDS = {
  '4242424242424242': { outcome: 'succeeded', description: 'Always succeeds: the payment is authorized.' },
  '4000000000009995': {
    outcome: 'declined',
    declineCode: 'insufficient_funds',
    description: 'Declined for insufficient funds: the payment fails.',
  },
  '4000000000003220': {
    outcome: 'requires_3ds',
    description: 'Requires 3-D Secure: the payment waits for a challenge result.',
  },
  '4000000000000119': {
    outcome: 'processor_error',
    description: 'Simulates a processor outage: the request fails with 502 and nothing is stored.',
  },
};

function lookupTestCard(cardNumber) {
  return Object.hasOwn(TEST_CARDS, cardNumber) ? TEST_CARDS[cardNumber] : undefined;
}

module.exports = { TEST_CARDS, lookupTestCard };

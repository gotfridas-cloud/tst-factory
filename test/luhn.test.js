const { isLuhnValid } = require('../src/payments/luhn');

describe('isLuhnValid', () => {
  it.each(['4242424242424242', '4000000000000002', '5555555555554444', '378282246310005'])(
    'accepts %s',
    (number) => {
      expect(isLuhnValid(number)).toBe(true);
    },
  );

  it.each(['4242424242424241', '4000000000000001', '1234567890123'])('rejects %s', (number) => {
    expect(isLuhnValid(number)).toBe(false);
  });
});

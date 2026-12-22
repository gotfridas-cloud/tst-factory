function createPaymentStore() {
  const payments = new Map();
  const idempotency = new Map();

  return {
    get(id) {
      return payments.get(id);
    },
    save(payment) {
      payments.set(payment.id, payment);
      return payment;
    },
    getIdempotencyRecord(key) {
      return idempotency.get(key);
    },
    saveIdempotencyRecord(key, record) {
      idempotency.set(key, record);
    },
  };
}

module.exports = { createPaymentStore };

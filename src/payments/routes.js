const express = require('express');
const { validateIdempotencyKey, validateCreatePayment } = require('./validation');

function paymentsRouter({ service }) {
  const router = express.Router();

  router.post('/', (req, res) => {
    const key = validateIdempotencyKey(req.get('Idempotency-Key'));
    const input = validateCreatePayment(req.body);
    const { payment } = service.createPayment(key, input);
    res.status(201).json(payment);
  });

  router.get('/:id', (req, res) => {
    res.status(200).json(service.getPayment(req.params.id));
  });

  return router;
}

module.exports = { paymentsRouter };

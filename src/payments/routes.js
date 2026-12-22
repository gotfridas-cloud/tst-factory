const express = require('express');
const {
  validateIdempotencyKey,
  validateCreatePayment,
  validateThreeDsResult,
  validateCaptureBody,
} = require('./validation');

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

  router.post('/:id/3ds', (req, res) => {
    const result = validateThreeDsResult(req.body);
    res.status(200).json(service.completeThreeDs(req.params.id, result));
  });

  router.post('/:id/capture', (req, res) => {
    const { amount } = validateCaptureBody(req.body);
    res.status(200).json(service.capturePayment(req.params.id, amount));
  });

  router.post('/:id/void', (req, res) => {
    res.status(200).json(service.voidPayment(req.params.id));
  });

  return router;
}

module.exports = { paymentsRouter };

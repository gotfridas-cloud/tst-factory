const express = require('express');
const { ApiError, errorBody } = require('./errors');
const { createPaymentStore } = require('./payments/store');
const { createPaymentService } = require('./payments/service');
const { paymentsRouter } = require('./payments/routes');
const { loadConfig } = require('./config');

function createApp({ store = createPaymentStore(), now, scheduler, config = loadConfig() } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json());

  const service = createPaymentService({
    store,
    now,
    scheduler,
    threeDsRedirectBaseUrl: config.threeDsRedirectBaseUrl,
  });

  app.get('/health', (req, res) => {
    res.status(200).json({ status: 'ok' });
  });

  app.use('/payments', paymentsRouter({ service }));

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof ApiError) {
      res.status(err.status).json(errorBody(err.code, err.message));
      return;
    }
    if (err.type === 'entity.parse.failed') {
      res.status(400).json(errorBody('invalid_json', 'The request body is not valid JSON.'));
      return;
    }
    // Other body-parser rejections (oversized body, unsupported charset) carry a 4xx status.
    if (err.type && err.status >= 400 && err.status < 500) {
      res.status(err.status).json(errorBody('invalid_request', 'The request body could not be read.'));
      return;
    }
    res.status(500).json(errorBody('internal_error', 'An unexpected error occurred.'));
  });

  return app;
}

module.exports = { createApp };

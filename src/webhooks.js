const crypto = require('node:crypto');

const SIGNATURE_HEADER = 'X-Webhook-Signature';
const EVENT_ID_HEADER = 'X-Webhook-Id';
const DEFAULT_RETRY_DELAYS_MS = [1000, 2000, 4000];

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sign(secret, body) {
  return `sha256=${crypto.createHmac('sha256', secret).update(body).digest('hex')}`;
}

function createWebhookDispatcher({
  url,
  secret,
  fetchImpl = globalThis.fetch,
  retryDelaysMs = DEFAULT_RETRY_DELAYS_MS,
  timeoutMs = 5000,
  sleep = defaultSleep,
  logger = console,
} = {}) {
  const sentEventIds = new Set();
  const chains = new Map();
  const inFlight = new Set();

  async function attempt(event, body) {
    try {
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          [SIGNATURE_HEADER]: sign(secret, body),
          [EVENT_ID_HEADER]: event.id,
        },
        body,
        // A redirect is not a successful delivery, so 3xx must not be followed.
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
      await res.body?.cancel();
      return res.status >= 200 && res.status < 300;
    } catch {
      return false;
    }
  }

  async function deliver(event) {
    const body = JSON.stringify(event);
    for (let i = 0; ; i += 1) {
      if (await attempt(event, body)) return { delivered: true, attempts: i + 1 };
      if (i >= retryDelaysMs.length) {
        logger.warn(`Webhook ${event.id} (${event.type}) was not delivered after ${i + 1} attempts.`);
        return { delivered: false, attempts: i + 1 };
      }
      await sleep(retryDelaysMs[i]);
    }
  }

  // Events for the same payment are delivered one after another so receivers see status
  // changes in order, even when an earlier event is being retried.
  function send(event, orderingKey) {
    if (!url || sentEventIds.has(event.id)) return;
    sentEventIds.add(event.id);

    const previous = chains.get(orderingKey) ?? Promise.resolve();
    const delivery = previous.then(() => deliver(event));
    chains.set(orderingKey, delivery);
    inFlight.add(delivery);
    delivery.finally(() => {
      inFlight.delete(delivery);
      if (chains.get(orderingKey) === delivery) chains.delete(orderingKey);
    });
  }

  async function idle() {
    while (inFlight.size > 0) {
      await Promise.allSettled([...inFlight]);
    }
  }

  return { enabled: Boolean(url), send, idle };
}

function statusChangedEvent({ payment, from, to }, now = () => new Date()) {
  return {
    id: `evt_${crypto.randomUUID()}`,
    type: 'payment.status_changed',
    created_at: now().toISOString(),
    data: {
      previous_status: from,
      status: to,
      payment: structuredClone(payment),
    },
  };
}

module.exports = {
  createWebhookDispatcher,
  statusChangedEvent,
  sign,
  SIGNATURE_HEADER,
  EVENT_ID_HEADER,
  DEFAULT_RETRY_DELAYS_MS,
};

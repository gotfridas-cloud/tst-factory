function loadConfig(env = process.env) {
  const webhookUrl = env.WEBHOOK_URL || null;
  const webhookSecret = env.WEBHOOK_SECRET || null;

  if (webhookUrl) {
    try {
      new URL(webhookUrl);
    } catch {
      throw new Error(`WEBHOOK_URL is not a valid URL: ${webhookUrl}`);
    }
    if (!webhookSecret) {
      throw new Error('WEBHOOK_SECRET is required when WEBHOOK_URL is set.');
    }
  }

  return {
    port: Number(env.PORT) || 3000,
    threeDsRedirectBaseUrl: env.THREE_DS_REDIRECT_BASE_URL || 'https://3ds.sandbox.invalid/challenge',
    webhookUrl,
    webhookSecret,
  };
}

module.exports = { loadConfig };

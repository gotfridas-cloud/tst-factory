function loadConfig(env = process.env) {
  return {
    port: Number(env.PORT) || 3000,
    threeDsRedirectBaseUrl: env.THREE_DS_REDIRECT_BASE_URL || 'https://3ds.sandbox.invalid/challenge',
  };
}

module.exports = { loadConfig };

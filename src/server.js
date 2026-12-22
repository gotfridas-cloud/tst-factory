const { createApp } = require('./app');
const { loadConfig } = require('./config');

const config = loadConfig();

createApp({ config }).listen(config.port, () => {
  console.log(`Payments Sandbox API listening on port ${config.port}`);
});

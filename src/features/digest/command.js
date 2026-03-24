const handlers = require('./handlers');

function register(app) {
  // /digest [on|off|now|time HH:MM] - Manage digest settings
  app.command('/digest', async ({ command, ack, respond, client }) => {
    await ack();
    await handlers.handleDigest({ command, respond, client });
  });
}

module.exports = { register };

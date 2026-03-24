const handlers = require('./handlers');

function register(app) {
  // /who [topic] - Find experts on a topic
  app.command('/who', async ({ command, ack, respond, client }) => {
    await ack();
    await handlers.handleWho({ command, respond, client });
  });
}

module.exports = { register };

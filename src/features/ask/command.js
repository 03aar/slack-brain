const handlers = require('./handlers');

function register(app) {
  // /ask [question] - Search workspace knowledge
  app.command('/ask', async ({ command, ack, respond, client }) => {
    await ack();
    await handlers.handleAsk({ command, respond, client });
  });
}

module.exports = { register };

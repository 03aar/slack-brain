const handlers = require('./handlers');

function register(app) {
  // /context @person #channel - Generate a briefing
  app.command('/context', async ({ command, ack, respond, client }) => {
    await ack();
    await handlers.handleContext({ command, respond, client });
  });

  // /context-update @person #channel - Incremental update
  app.command('/context-update', async ({ command, ack, respond, client }) => {
    await ack();
    await handlers.handleContextUpdate({ command, respond, client });
  });
}

module.exports = { register };

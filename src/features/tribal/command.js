const handlers = require('./handlers');
const reactions = require('./reactions');

function register(app) {
  // /know [query] - Search captured knowledge
  app.command('/know', async ({ command, ack, respond, client }) => {
    await ack();
    await handlers.handleKnow({ command, respond, client });
  });

  // Reaction handler for knowledge capture
  app.event('reaction_added', async ({ event, client }) => {
    await reactions.handleReactionAdded({ event, client });
  });

  app.event('reaction_removed', async ({ event, client }) => {
    await reactions.handleReactionRemoved({ event, client });
  });
}

module.exports = { register };

const handlers = require('./handlers');
const modal = require('./modal');

function register(app) {
  // /decision - Open decision logging modal
  app.command('/decision', async ({ command, ack, client }) => {
    await ack();
    await modal.openDecisionModal({ command, client });
  });

  // /find-decision [query] - Search decisions
  app.command('/find-decision', async ({ command, ack, respond, client }) => {
    await ack();
    await handlers.handleFindDecision({ command, respond, client });
  });

  // Modal submission
  app.view('decision_modal', async ({ ack, view, body, client }) => {
    await ack();
    await handlers.handleDecisionSubmission({ view, body, client });
  });
}

module.exports = { register };

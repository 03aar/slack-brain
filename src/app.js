require('dotenv').config();

const { App, InstallProvider } = require('@slack/bolt');
const config = require('./config');
const logger = require('./services/logger');
const models = require('./models');
const db = require('./config/database');

// Import features
const askFeature = require('./features/ask/command');
const askHandlers = require('./features/ask/handlers');
const whoFeature = require('./features/who/command');
const tribalFeature = require('./features/tribal/command');
const tribalReactions = require('./features/tribal/reactions');
const decisionFeature = require('./features/decision/command');
const contextFeature = require('./features/context/command');
const digestFeature = require('./features/digest/command');
const digestHandlers = require('./features/digest/handlers');

// Import services
const homeTab = require('./home/tab');
const indexer = require('./services/indexer');
const { setupOAuth, onInstallation } = require('./oauth/install');
const { setupWorkers, closeQueues } = require('./jobs/queue');
const { startDigestScheduler } = require('./features/digest/scheduler');

// Initialize the Bolt app
const app = new App({
  signingSecret: config.slack.signingSecret,
  clientId: config.slack.clientId,
  clientSecret: config.slack.clientSecret,
  stateSecret: config.slack.stateSecret,
  appToken: config.slack.appToken,
  socketMode: !!config.slack.appToken,
  port: config.app.port,
  installerOptions: {
    directInstall: true,
    stateVerification: true,
  },
  installationStore: {
    storeInstallation: async (installation) => {
      const teamId = installation.team?.id;
      const botToken = installation.bot?.token;
      const installedBy = installation.user?.id;

      logger.info('New installation', { teamId });

      await models.workspaces.upsert(teamId, {
        teamName: installation.team?.name || 'Unknown',
        botToken,
        botUserId: installation.bot?.userId,
        installedBy,
      });

      // Run post-installation setup
      await onInstallation({ teamId, botToken, installedByUserId: installedBy });
    },
    fetchInstallation: async (installQuery) => {
      const teamId = installQuery.teamId;
      const workspace = await models.workspaces.get(teamId);

      if (!workspace) {
        throw new Error(`No installation found for team ${teamId}`);
      }

      return {
        team: { id: teamId, name: workspace.team_name },
        bot: {
          token: workspace.bot_token,
          userId: workspace.bot_user_id,
        },
      };
    },
    deleteInstallation: async (installQuery) => {
      const teamId = installQuery.teamId;
      await models.workspaces.delete(teamId);
      logger.info('Installation deleted', { teamId });
    },
  },
});

// Register all features
askFeature.register(app);
askHandlers.registerActions(app);
whoFeature.register(app);
tribalFeature.register(app);
tribalReactions.registerActions(app);
decisionFeature.register(app);
contextFeature.register(app);
digestFeature.register(app);
digestHandlers.registerActions(app);

// Register Home Tab
homeTab.register(app);
homeTab.registerActions(app);

// Register real-time indexer
indexer.register(app);
indexer.registerActions(app);

// Register OAuth handlers
setupOAuth(app);

// Start the app
async function start() {
  try {
    // Set up job workers
    setupWorkers();

    // Start digest scheduler
    startDigestScheduler();

    // Start the Bolt app
    await app.start();

    logger.info(`SlackBrain is running on port ${config.app.port}`, {
      env: config.app.env,
      socketMode: !!config.slack.appToken,
    });
  } catch (err) {
    logger.error('Failed to start SlackBrain', { error: err.message });
    process.exit(1);
  }
}

// Graceful shutdown
async function shutdown(signal) {
  logger.info(`Received ${signal}, shutting down gracefully...`);

  try {
    await closeQueues();
    await db.pool.end();
    process.exit(0);
  } catch (err) {
    logger.error('Error during shutdown', { error: err.message });
    process.exit(1);
  }
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

start();

module.exports = { app };

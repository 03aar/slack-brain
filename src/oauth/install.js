const models = require('../models');
const { addJob } = require('../jobs/queue');
const logger = require('../services/logger');

function setupOAuth(app) {
  // Handle successful installation
  app.event('app_home_opened', async () => {
    // Home tab opening is handled separately
  });

  // Handle token revocation
  app.event('tokens_revoked', async ({ event }) => {
    logger.info('Tokens revoked', { tokens: event.tokens });
  });

  // Handle uninstall
  app.event('app_uninstalled', async ({ context }) => {
    const teamId = context.teamId;
    logger.info('App uninstalled', { teamId });

    try {
      // Clean up workspace data
      const vector = require('../services/vector');
      await vector.deleteTeamVectors(teamId);
      await models.workspaces.delete(teamId);
      logger.info('Workspace data cleaned up', { teamId });
    } catch (err) {
      logger.error('Error cleaning up workspace', { error: err.message, teamId });
    }
  });
}

/**
 * Post-installation setup: index existing channels
 */
async function onInstallation({ teamId, botToken, installedByUserId }) {
  const { WebClient } = require('@slack/web-api');
  const client = new WebClient(botToken);

  try {
    // Get workspace info
    const teamInfo = await client.team.info();
    const teamName = teamInfo.team?.name || 'Unknown';

    // Save workspace
    await models.workspaces.upsert(teamId, {
      teamName,
      botToken,
      botUserId: (await client.auth.test()).user_id,
      installedBy: installedByUserId,
    });

    // Set up installer as admin
    const db = require('../config/database');
    await db.query(
      `INSERT INTO workspace_users (team_id, user_id, role) VALUES ($1, $2, 'owner')
       ON CONFLICT (team_id, user_id) DO UPDATE SET role = 'owner'`,
      [teamId, installedByUserId]
    );

    // List and start indexing public channels
    const channels = await client.conversations.list({
      types: 'public_channel',
      limit: 200,
    });

    for (const channel of (channels.channels || [])) {
      if (channel.is_archived) continue;

      // Join the channel first
      try {
        await client.conversations.join({ channel: channel.id });
      } catch {
        // May already be a member or can't join
      }

      // Queue indexing job
      await addJob('indexMessages', {
        teamId,
        channelId: channel.id,
        channelName: channel.name,
      }, {
        delay: Math.random() * 30000, // Stagger jobs to avoid rate limits
      });
    }

    logger.info('Installation setup completed', {
      teamId,
      teamName,
      channelCount: (channels.channels || []).length,
    });

    // Send welcome message to installer
    await client.chat.postMessage({
      channel: installedByUserId,
      blocks: [
        {
          type: 'header',
          text: { type: 'plain_text', text: ':brain: Welcome to SlackBrain!' },
        },
        {
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: 'SlackBrain is now indexing your workspace messages. This may take a few minutes depending on your message history.',
          },
        },
        { type: 'divider' },
        {
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: '*Here\'s what you can do:*\n\n:mag: `/ask [question]` - Search workspace knowledge\n:busts_in_silhouette: `/who [topic]` - Find internal experts\n:books: React with :books: emoji - Capture knowledge\n:clipboard: `/decision` - Log a decision\n:page_facing_up: `/context @person #channel` - Generate briefing\n:newspaper: `/digest on` - Enable daily digest',
          },
        },
        { type: 'divider' },
        {
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: ':gear: Visit the *Home Tab* in this app for your dashboard and settings.',
          },
        },
      ],
      text: 'Welcome to SlackBrain!',
    });
  } catch (err) {
    logger.error('Error during installation setup', { error: err.message, teamId });
  }
}

module.exports = { setupOAuth, onInstallation };

const models = require('../../models');
const config = require('../../config');
const logger = require('../../services/logger');
const { addJob } = require('../../jobs/queue');

async function handleDigest({ command, respond }) {
  const { team_id: teamId, user_id: userId, text } = command;
  const args = text.trim().toLowerCase().split(/\s+/);
  const subcommand = args[0] || '';

  try {
    switch (subcommand) {
      case 'on':
        await handleDigestOn(teamId, userId, respond);
        break;
      case 'off':
        await handleDigestOff(teamId, userId, respond);
        break;
      case 'now':
        await handleDigestNow(teamId, userId, respond);
        break;
      case 'time':
        await handleDigestTime(teamId, userId, args[1], respond);
        break;
      case 'status':
      case '':
        await handleDigestStatus(teamId, userId, respond);
        break;
      default:
        await respond({
          response_type: 'ephemeral',
          text: ':newspaper: *Digest Commands:*\n• `/digest on` - Enable daily digest\n• `/digest off` - Disable daily digest\n• `/digest now` - Get a digest right now\n• `/digest time HH:MM` - Set delivery time (24h format)\n• `/digest status` - Check your settings',
        });
    }
  } catch (err) {
    logger.error('Error handling /digest', { error: err.message, teamId, userId });
    await respond({
      response_type: 'ephemeral',
      text: ':warning: Sorry, I encountered an error. Please try again.',
    });
  }
}

async function handleDigestOn(teamId, userId, respond) {
  await models.digests.upsertPreferences(teamId, userId, {
    enabled: true,
    delivery_hour: config.features.defaultDigestHour,
    timezone: config.features.defaultDigestTimezone,
  });

  await respond({
    response_type: 'ephemeral',
    text: `:white_check_mark: Daily digest enabled! You'll receive it at ${config.features.defaultDigestHour}:00 ${config.features.defaultDigestTimezone}.\nUse \`/digest time HH:MM\` to change the delivery time.`,
  });

  await models.analytics.track(teamId, userId, 'enable', 'digest');
}

async function handleDigestOff(teamId, userId, respond) {
  await models.digests.upsertPreferences(teamId, userId, {
    enabled: false,
    delivery_hour: config.features.defaultDigestHour,
    timezone: config.features.defaultDigestTimezone,
  });

  await respond({
    response_type: 'ephemeral',
    text: ':no_bell: Daily digest disabled. Use `/digest on` to re-enable.',
  });

  await models.analytics.track(teamId, userId, 'disable', 'digest');
}

async function handleDigestNow(teamId, userId, respond) {
  await respond({
    response_type: 'ephemeral',
    text: ':brain: Generating your catch-me-up digest...',
  });

  await addJob('generateDigest', {
    teamId,
    userId,
    onDemand: true,
  });

  await models.analytics.track(teamId, userId, 'on_demand', 'digest');
}

async function handleDigestTime(teamId, userId, time, respond) {
  if (!time || !/^\d{1,2}:\d{2}$/.test(time)) {
    await respond({
      response_type: 'ephemeral',
      text: ':clock3: Please provide a time in HH:MM format (24-hour). Example: `/digest time 09:00`',
    });
    return;
  }

  const [hourStr] = time.split(':');
  const hour = parseInt(hourStr, 10);

  if (hour < 0 || hour > 23) {
    await respond({
      response_type: 'ephemeral',
      text: ':warning: Hour must be between 0 and 23.',
    });
    return;
  }

  await models.digests.upsertPreferences(teamId, userId, {
    enabled: true,
    delivery_hour: hour,
    timezone: config.features.defaultDigestTimezone,
  });

  await respond({
    response_type: 'ephemeral',
    text: `:white_check_mark: Digest delivery time set to ${time} ${config.features.defaultDigestTimezone}.`,
  });
}

async function handleDigestStatus(teamId, userId, respond) {
  const prefs = await models.digests.getPreferences(teamId, userId);

  if (!prefs) {
    await respond({
      response_type: 'ephemeral',
      text: ':newspaper: You haven\'t set up your daily digest yet.\n• `/digest on` - Enable daily digest\n• `/digest now` - Get one right now',
    });
    return;
  }

  const lastDelivered = prefs.last_delivered_at
    ? new Date(prefs.last_delivered_at).toLocaleString()
    : 'Never';

  await respond({
    response_type: 'ephemeral',
    text: `:newspaper: *Your Digest Settings:*\n• Status: ${prefs.enabled ? ':white_check_mark: Enabled' : ':no_bell: Disabled'}\n• Delivery Time: ${prefs.delivery_hour}:00 ${prefs.timezone}\n• Last Delivered: ${lastDelivered}`,
  });
}

/**
 * Process digest generation (called by job worker)
 */
async function processDigest({ teamId, userId, onDemand }) {
  const workspace = await models.workspaces.get(teamId);
  if (!workspace) throw new Error(`Workspace ${teamId} not found`);

  const { WebClient } = require('@slack/web-api');
  const client = new WebClient(workspace.bot_token);

  // Get user info
  const userInfo = await client.users.info({ user: userId });
  const userName = userInfo.user?.real_name || userInfo.user?.name || 'unknown';

  // Get user's active channels
  const userChannels = await client.users.conversations({
    user: userId,
    types: 'public_channel,private_channel',
    limit: 50,
  });

  const activeChannels = userChannels.channels || [];

  // Gather messages from last 24 hours across user's channels
  const oneDayAgo = String((Date.now() / 1000) - 86400);
  const allMessages = [];

  for (const channel of activeChannels.slice(0, 20)) {
    try {
      const history = await client.conversations.history({
        channel: channel.id,
        oldest: oneDayAgo,
        limit: 50,
      });

      for (const msg of (history.messages || [])) {
        if (!msg.user || !msg.text) continue;
        allMessages.push({
          channel_id: channel.id,
          channel_name: channel.name,
          user_id: msg.user,
          user_name: msg.user, // Will be resolved by AI
          text: msg.text,
          ts: msg.ts,
        });
      }
    } catch {
      // Channel may not be accessible
    }
  }

  if (allMessages.length === 0) {
    if (onDemand) {
      await client.chat.postMessage({
        channel: userId,
        text: ':newspaper: No significant activity in your channels in the last 24 hours. All quiet!',
      });
    }
    return;
  }

  // Build user context for AI
  const userContext = {
    active_channels: activeChannels.map((c) => `#${c.name}`),
    expertise_topics: [], // Could be enriched from /who data
    role: userInfo.user?.profile?.title || '',
  };

  // Generate AI digest
  const ai = require('../../services/ai');
  const digestText = await ai.generateDigest(userName, userContext, allMessages);

  // Save digest
  await models.digests.saveDigest({
    team_id: teamId,
    user_id: userId,
    digest_text: digestText,
    items_included: allMessages.length,
  });

  // Send as DM
  await client.chat.postMessage({
    channel: userId,
    blocks: [
      {
        type: 'header',
        text: { type: 'plain_text', text: ':newspaper: Your Daily Digest' },
      },
      {
        type: 'context',
        elements: [{
          type: 'mrkdwn',
          text: `${new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })} • ${allMessages.length} messages analyzed across ${activeChannels.length} channels`,
        }],
      },
      { type: 'divider' },
      {
        type: 'section',
        text: { type: 'mrkdwn', text: digestText },
      },
      { type: 'divider' },
      {
        type: 'actions',
        elements: [
          {
            type: 'button',
            text: { type: 'plain_text', text: ':arrows_counterclockwise: Catch me up (last 48h)' },
            action_id: 'digest_catch_up',
          },
          {
            type: 'button',
            text: { type: 'plain_text', text: ':gear: Settings' },
            action_id: 'digest_settings',
          },
        ],
      },
    ],
    text: 'Your Daily Digest',
  });
}

function registerActions(app) {
  app.action('digest_catch_up', async ({ ack, body }) => {
    await ack();
    const teamId = body.team?.id;
    const userId = body.user?.id;
    await addJob('generateDigest', { teamId, userId, onDemand: true });
  });

  app.action('digest_settings', async ({ ack, body, respond }) => {
    await ack();
    if (respond) {
      await respond({
        response_type: 'ephemeral',
        replace_original: false,
        text: ':gear: *Digest Settings:*\n• `/digest on` / `/digest off` - Toggle\n• `/digest time HH:MM` - Set delivery time\n• `/digest status` - Check settings',
      });
    }
  });
}

module.exports = { handleDigest, processDigest, registerActions };

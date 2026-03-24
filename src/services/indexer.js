const { indexSingleMessage } = require('../jobs/indexMessages');
const { checkAndSuggestKnowledge } = require('../features/tribal/handlers');
const ai = require('./ai');
const logger = require('./logger');

/**
 * Register event handlers for real-time message indexing
 */
function register(app) {
  // Index new messages in public channels
  app.event('message', async ({ event, client }) => {
    // Skip bot messages, edits, deletes, and subtypes we don't want
    if (event.bot_id) return;
    if (event.subtype && !['thread_broadcast'].includes(event.subtype)) return;
    if (!event.text || event.text.trim().length === 0) return;

    try {
      const authResult = await client.auth.test();
      const teamId = authResult.team_id;

      // Get channel name
      let channelName = 'unknown';
      try {
        const channelInfo = await client.conversations.info({ channel: event.channel });
        channelName = channelInfo.channel?.name || 'unknown';
      } catch {
        // Private channel or DM
      }

      // Get user name
      let userName = event.user;
      try {
        const userInfo = await client.users.info({ user: event.user });
        userName = userInfo.user?.real_name || userInfo.user?.name || event.user;
      } catch {
        // User might be deactivated
      }

      // Get permalink
      let permalink;
      try {
        const result = await client.chat.getPermalink({
          channel: event.channel,
          message_ts: event.ts,
        });
        permalink = result.permalink;
      } catch {
        // Not critical
      }

      // Index the message
      await indexSingleMessage({
        teamId,
        channelId: event.channel,
        channelName,
        message: event,
        userName,
        permalink,
      });

      // Check if this is a question and suggest knowledge
      await checkAndSuggestKnowledge({
        teamId,
        channelId: event.channel,
        text: event.text,
        threadTs: event.thread_ts || event.ts,
        client,
      });

      // Check for decision points in thread conversations
      if (event.thread_ts) {
        await checkDecisionPoint({
          teamId,
          channelId: event.channel,
          threadTs: event.thread_ts,
          client,
        });
      }
    } catch (err) {
      logger.error('Error processing message event', { error: err.message, channel: event.channel });
    }
  });

  // Handle new member joins for auto-briefing suggestion
  app.event('member_joined_channel', async ({ event, client }) => {
    try {
      const authResult = await client.auth.test();
      const teamId = authResult.team_id;

      // Suggest a briefing
      await client.chat.postEphemeral({
        channel: event.channel,
        user: event.user,
        text: `:wave: Welcome! Want a briefing on what's been happening in this channel? Ask a teammate to run \`/context <@${event.user}> <#${event.channel}>\``,
      });
    } catch (err) {
      logger.error('Error handling member join', { error: err.message });
    }
  });
}

/**
 * Check if a thread conversation has reached a decision point
 */
async function checkDecisionPoint({ teamId, channelId, threadTs, client }) {
  try {
    // Get thread messages
    const result = await client.conversations.replies({
      channel: channelId,
      ts: threadTs,
      limit: 20,
    });

    const messages = result.messages || [];
    if (messages.length < 4) return; // Need enough context

    // Only check every 5th message to avoid over-suggesting
    if (messages.length % 5 !== 0) return;

    const enrichedMessages = messages.slice(-10).map((m) => ({
      user_name: m.user,
      text: m.text || '',
    }));

    const detection = await ai.detectDecisionPoint(enrichedMessages);

    if (detection.is_decision && detection.confidence > 0.75) {
      await client.chat.postMessage({
        channel: channelId,
        thread_ts: threadTs,
        blocks: [
          {
            type: 'section',
            text: {
              type: 'mrkdwn',
              text: `:clipboard: *It looks like a decision was made here!*\n\n"${detection.suggested_title}"\n\nWant to log it for future reference?`,
            },
          },
          {
            type: 'actions',
            elements: [
              {
                type: 'button',
                text: { type: 'plain_text', text: ':clipboard: Log Decision' },
                action_id: 'auto_decision_log',
                style: 'primary',
                value: JSON.stringify({
                  title: detection.suggested_title,
                  description: detection.suggested_description,
                  alternatives: (detection.alternatives_mentioned || []).join('\n'),
                  reasoning: detection.reasoning_captured,
                  channel_id: channelId,
                }),
              },
              {
                type: 'button',
                text: { type: 'plain_text', text: 'Dismiss' },
                action_id: 'auto_decision_dismiss',
              },
            ],
          },
        ],
      });
    }
  } catch (err) {
    logger.error('Error checking decision point', { error: err.message });
  }
}

function registerActions(app) {
  app.action('auto_decision_log', async ({ ack, body, client }) => {
    await ack();
    const data = JSON.parse(body.actions[0].value);
    const { openDecisionModal } = require('../features/decision/modal');

    // Open pre-filled decision modal
    await openDecisionModal({
      client,
      command: {
        trigger_id: body.trigger_id,
        channel_id: data.channel_id,
        channel_name: '',
      },
      prefill: {
        title: data.title,
        description: data.description,
        alternatives: data.alternatives,
        reasoning: data.reasoning,
      },
    });
  });

  app.action('auto_decision_dismiss', async ({ ack }) => {
    await ack();
  });
}

module.exports = { register, registerActions };

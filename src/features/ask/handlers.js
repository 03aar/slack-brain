const vector = require('../../services/vector');
const ai = require('../../services/ai');
const models = require('../../models');
const config = require('../../config');
const logger = require('../../services/logger');

async function handleAsk({ command, respond, client }) {
  const { team_id: teamId, user_id: userId, text: question, channel_id: channelId } = command;

  if (!question || question.trim().length === 0) {
    await respond({
      response_type: 'ephemeral',
      text: ':mag: Please provide a question. Usage: `/ask How do we deploy to production?`',
    });
    return;
  }

  await respond({
    response_type: 'ephemeral',
    text: ':brain: Searching your workspace knowledge...',
  });

  try {
    // Track analytics
    await models.analytics.track(teamId, userId, 'search', 'ask', { query: question });

    // Check tier for search range
    const workspace = await models.workspaces.get(teamId);
    const tier = workspace?.tier || 'free';
    const filter = {};

    if (tier === 'free') {
      const thirtyDaysAgo = new Date();
      thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
      filter.created_at = { $gte: thirtyDaysAgo.toISOString() };
    }

    // Search vector DB
    const results = await vector.querySimilar(teamId, question, {
      topK: 10,
      filter,
    });

    if (results.length === 0) {
      await handleNoResults({ teamId, userId, question, channelId, respond, client });
      return;
    }

    // Get top results with metadata
    const topResults = results.slice(0, 5).map((r) => ({
      text: r.metadata?.text || '',
      channel_name: r.metadata?.channel_name || 'unknown',
      user_name: r.metadata?.user_name || 'unknown',
      user_id: r.metadata?.user_id || '',
      timestamp: r.metadata?.timestamp || '',
      permalink: r.metadata?.permalink || '',
      score: r.score,
    }));

    // Generate AI summary
    const answer = await ai.summarizeAnswer(question, topResults);

    // Build source links
    const sources = topResults.slice(0, 3).map((r, i) => {
      const link = r.permalink
        ? `<${r.permalink}|View message>`
        : `#${r.channel_name}`;
      return `${i + 1}. @${r.user_name} in ${link} (${Math.round(r.score * 100)}% match)`;
    }).join('\n');

    // Track success
    await models.analytics.track(teamId, userId, 'search_success', 'ask', {
      query: question,
      result_count: topResults.length,
      top_score: topResults[0]?.score,
    });

    await respond({
      response_type: 'ephemeral',
      blocks: [
        {
          type: 'header',
          text: { type: 'plain_text', text: ':brain: SlackBrain Answer' },
        },
        {
          type: 'section',
          text: { type: 'mrkdwn', text: `*Question:* ${question}` },
        },
        { type: 'divider' },
        {
          type: 'section',
          text: { type: 'mrkdwn', text: answer },
        },
        { type: 'divider' },
        {
          type: 'section',
          text: { type: 'mrkdwn', text: `*Sources:*\n${sources}` },
        },
        {
          type: 'actions',
          elements: [
            {
              type: 'button',
              text: { type: 'plain_text', text: ':thumbsup: Helpful' },
              action_id: 'ask_helpful',
              value: JSON.stringify({ question, result_count: topResults.length }),
            },
            {
              type: 'button',
              text: { type: 'plain_text', text: ':thumbsdown: Not helpful' },
              action_id: 'ask_not_helpful',
              value: JSON.stringify({ question }),
            },
            {
              type: 'button',
              text: { type: 'plain_text', text: ':loudspeaker: Share to channel' },
              action_id: 'ask_share',
              value: JSON.stringify({ question, answer: answer.substring(0, 2000) }),
            },
          ],
        },
      ],
    });
  } catch (err) {
    logger.error('Error handling /ask', { error: err.message, teamId, userId });
    await respond({
      response_type: 'ephemeral',
      text: ':warning: Sorry, I encountered an error while searching. Please try again.',
    });
  }
}

async function handleNoResults({ teamId, userId, question, channelId, respond, client }) {
  // Check for Q&A channel
  const qaChannelName = config.features.qaChannelName;

  try {
    // Find or create Q&A channel
    const channelsResult = await client.conversations.list({
      types: 'public_channel',
      limit: 1000,
    });

    const qaChannel = channelsResult.channels.find((c) => c.name === qaChannelName);

    if (qaChannel) {
      // Post to Q&A channel
      await client.chat.postMessage({
        channel: qaChannel.id,
        blocks: [
          {
            type: 'section',
            text: {
              type: 'mrkdwn',
              text: `:question: *Unanswered Question from <@${userId}>:*\n\n${question}`,
            },
          },
          {
            type: 'context',
            elements: [
              {
                type: 'mrkdwn',
                text: `Asked in <#${channelId}> via /ask • SlackBrain couldn't find an existing answer`,
              },
            ],
          },
        ],
      });

      // Find likely experts via vector search
      const experts = await vector.queryExpertMessages(teamId, question, { topK: 20 });
      const topExperts = experts.slice(0, 3);

      if (topExperts.length > 0) {
        const expertMentions = topExperts.map((e) => `<@${e.user_id}>`).join(', ');
        await client.chat.postMessage({
          channel: qaChannel.id,
          text: `:brain: People who might know: ${expertMentions}`,
        });
      }

      await respond({
        response_type: 'ephemeral',
        text: `:mag: I couldn't find an existing answer to your question. I've posted it to <#${qaChannel.id}> so the team can help.`,
      });
    } else {
      await respond({
        response_type: 'ephemeral',
        text: ':mag: I couldn\'t find an answer to your question in the workspace history. Try rephrasing or asking in a relevant channel.',
      });
    }
  } catch (err) {
    logger.error('Error handling no results', { error: err.message });
    await respond({
      response_type: 'ephemeral',
      text: ':mag: I couldn\'t find an answer to your question. Try rephrasing or asking in a relevant channel.',
    });
  }

  await models.analytics.track(teamId, userId, 'search_no_results', 'ask', { query: question });
}

function registerActions(app) {
  app.action('ask_helpful', async ({ ack, body }) => {
    await ack();
    const teamId = body.team?.id;
    const userId = body.user?.id;
    await models.analytics.track(teamId, userId, 'feedback_helpful', 'ask', JSON.parse(body.actions[0].value));
  });

  app.action('ask_not_helpful', async ({ ack, body }) => {
    await ack();
    const teamId = body.team?.id;
    const userId = body.user?.id;
    await models.analytics.track(teamId, userId, 'feedback_not_helpful', 'ask', JSON.parse(body.actions[0].value));
  });

  app.action('ask_share', async ({ ack, body, client }) => {
    await ack();
    const data = JSON.parse(body.actions[0].value);
    const channelId = body.channel?.id;
    if (channelId) {
      await client.chat.postMessage({
        channel: channelId,
        blocks: [
          {
            type: 'section',
            text: {
              type: 'mrkdwn',
              text: `:brain: *SlackBrain Answer*\n\n*Q:* ${data.question}\n\n${data.answer}`,
            },
          },
          {
            type: 'context',
            elements: [
              { type: 'mrkdwn', text: `Shared by <@${body.user.id}> via /ask` },
            ],
          },
        ],
      });
    }
  });
}

module.exports = { handleAsk, registerActions };

const vector = require('../../services/vector');
const models = require('../../models');
const logger = require('../../services/logger');

async function handleKnow({ command, respond }) {
  const { team_id: teamId, user_id: userId, text: query } = command;

  if (!query || query.trim().length === 0) {
    // Show recent knowledge items
    const items = await models.knowledge.getByTeam(teamId, { limit: 10 });

    if (items.length === 0) {
      await respond({
        response_type: 'ephemeral',
        text: `:books: No knowledge captured yet. React to any message with :${require('../../config').features.tribalEmoji}: to capture it!`,
      });
      return;
    }

    const blocks = [
      {
        type: 'header',
        text: { type: 'plain_text', text: ':books: Recent Knowledge Items' },
      },
      { type: 'divider' },
    ];

    for (const item of items.slice(0, 5)) {
      blocks.push({
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `*${item.title}*\n${item.summary}\n_${item.category} • ${item.knowledge_type} • by @${item.author_user_name}_`,
        },
        accessory: item.permalink ? {
          type: 'button',
          text: { type: 'plain_text', text: 'View' },
          url: item.permalink,
          action_id: `know_view_${item.id}`,
        } : undefined,
      });
    }

    await respond({ response_type: 'ephemeral', blocks });
    return;
  }

  await respond({
    response_type: 'ephemeral',
    text: `:mag: Searching knowledge base for "${query}"...`,
  });

  try {
    await models.analytics.track(teamId, userId, 'search', 'tribal', { query });

    // Search vector DB for knowledge items
    const results = await vector.querySimilar(teamId, query, {
      topK: 10,
      filter: { type: { $eq: 'knowledge' } },
    });

    if (results.length === 0) {
      await respond({
        response_type: 'ephemeral',
        text: `:mag: No knowledge items found for "${query}". Try different keywords.`,
      });
      return;
    }

    const blocks = [
      {
        type: 'header',
        text: { type: 'plain_text', text: `:books: Knowledge: "${query}"` },
      },
      { type: 'divider' },
    ];

    for (const result of results.slice(0, 5)) {
      const meta = result.metadata;
      blocks.push({
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `*${meta.title || 'Untitled'}* (${Math.round(result.score * 100)}% match)\n${meta.summary || meta.original_text?.substring(0, 200) || ''}\n_${meta.category} • ${meta.knowledge_type} • #${meta.channel_name} by @${meta.user_name}_`,
        },
      });
    }

    await respond({ response_type: 'ephemeral', blocks });
  } catch (err) {
    logger.error('Error handling /know', { error: err.message, teamId, userId });
    await respond({
      response_type: 'ephemeral',
      text: ':warning: Sorry, I encountered an error searching the knowledge base.',
    });
  }
}

/**
 * Auto-suggest knowledge when someone asks a question
 */
async function checkAndSuggestKnowledge({ teamId, channelId, text, threadTs, client }) {
  // Quick heuristic: does the message look like a question?
  const isQuestion = text.includes('?') ||
    /^(how|what|why|when|where|who|can|does|is|are|should|could|would)\b/i.test(text);

  if (!isQuestion) return;

  try {
    const results = await vector.querySimilar(teamId, text, {
      topK: 3,
      filter: { type: { $eq: 'knowledge' } },
    });

    // Only suggest if we have a high-confidence match
    const highConfidence = results.filter((r) => r.score > 0.85);
    if (highConfidence.length === 0) return;

    const best = highConfidence[0];
    const meta = best.metadata;

    await client.chat.postMessage({
      channel: channelId,
      thread_ts: threadTs,
      text: `:brain: *SlackBrain found a relevant knowledge item:*\n\n*${meta.title}*\n${meta.summary}\n\n_${meta.category} • ${meta.knowledge_type}_`,
    });

    // Track the suggestion
    const authResult = await client.auth.test();
    await models.analytics.track(authResult.team_id, null, 'auto_suggest', 'tribal', {
      score: best.score,
    });
  } catch (err) {
    logger.error('Error suggesting knowledge', { error: err.message });
  }
}

module.exports = { handleKnow, checkAndSuggestKnowledge };

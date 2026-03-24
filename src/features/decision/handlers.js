const vector = require('../../services/vector');
const models = require('../../models');
const config = require('../../config');
const logger = require('../../services/logger');

async function handleDecisionSubmission({ view, body, client }) {
  const values = view.state.values;
  const metadata = JSON.parse(view.private_metadata);
  const userId = body.user.id;
  const teamId = body.team.id;

  try {
    const userInfo = await client.users.info({ user: userId });
    const userName = userInfo.user?.real_name || userInfo.user?.name || 'unknown';

    const title = values.title_block.title.value;
    const description = values.description_block.description.value;
    const alternatives = values.alternatives_block.alternatives.value || '';
    const reasoning = values.reasoning_block.reasoning.value || '';
    const involvedUsers = values.involved_block.involved_users.selected_users || [];
    const category = values.category_block.category.selected_option.value;
    const impactLevel = values.impact_block.impact_level.selected_option.value;

    // Generate vector embedding
    const embeddingText = `Decision: ${title}. ${description}. Alternatives: ${alternatives}. Reasoning: ${reasoning}`;
    const embedding = await vector.generateEmbedding(embeddingText);
    const vectorId = `decision_${teamId}_${Date.now()}`;

    await vector.upsertMessages(teamId, [{
      id: vectorId,
      values: embedding,
      metadata: {
        type: 'decision',
        title,
        description: description.substring(0, 500),
        category,
        impact_level: impactLevel,
        user_name: userName,
        channel_name: metadata.channel_name,
        timestamp: new Date().toISOString(),
      },
    }]);

    // Save to database
    const decision = await models.decisions.create({
      team_id: teamId,
      title,
      description,
      alternatives,
      reasoning,
      involved_users: involvedUsers,
      category,
      impact_level: impactLevel,
      channel_id: metadata.channel_id,
      channel_name: metadata.channel_name,
      logged_by_user_id: userId,
      logged_by_user_name: userName,
      vector_id: vectorId,
    });

    // Build the decision card
    const impactEmoji = {
      low: ':small_blue_diamond:',
      medium: ':large_blue_diamond:',
      high: ':red_circle:',
      critical: ':rotating_light:',
    };

    const involvedMentions = involvedUsers.map((u) => `<@${u}>`).join(', ') || 'None specified';

    const decisionBlocks = [
      {
        type: 'header',
        text: { type: 'plain_text', text: ':clipboard: Decision Logged' },
      },
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `*${title}*\n${impactEmoji[impactLevel] || ''} ${impactLevel.charAt(0).toUpperCase() + impactLevel.slice(1)} Impact • ${category}`,
        },
      },
      { type: 'divider' },
      {
        type: 'section',
        text: { type: 'mrkdwn', text: `*Description:*\n${description}` },
      },
    ];

    if (alternatives) {
      decisionBlocks.push({
        type: 'section',
        text: { type: 'mrkdwn', text: `*Alternatives Considered:*\n${alternatives}` },
      });
    }

    if (reasoning) {
      decisionBlocks.push({
        type: 'section',
        text: { type: 'mrkdwn', text: `*Reasoning:*\n${reasoning}` },
      });
    }

    decisionBlocks.push(
      {
        type: 'section',
        text: { type: 'mrkdwn', text: `*People Involved:* ${involvedMentions}` },
      },
      {
        type: 'context',
        elements: [{
          type: 'mrkdwn',
          text: `Logged by <@${userId}> • Decision #${decision.id} • ${new Date().toLocaleDateString()}`,
        }],
      }
    );

    // Post to the channel
    if (metadata.channel_id) {
      await client.chat.postMessage({
        channel: metadata.channel_id,
        blocks: decisionBlocks,
        text: `Decision logged: ${title}`,
      });
    }

    // Post to decision log channel
    const decisionLogChannelName = config.features.decisionLogChannelName;
    try {
      const channelsResult = await client.conversations.list({
        types: 'public_channel',
        limit: 1000,
      });
      const logChannel = channelsResult.channels.find((c) => c.name === decisionLogChannelName);

      if (logChannel && logChannel.id !== metadata.channel_id) {
        await client.chat.postMessage({
          channel: logChannel.id,
          blocks: decisionBlocks,
          text: `Decision logged: ${title}`,
        });
      }
    } catch (err) {
      logger.warn('Could not post to decision log channel', { error: err.message });
    }

    await models.analytics.track(teamId, userId, 'log', 'decision', {
      category,
      impact_level: impactLevel,
      decision_id: decision.id,
    });
  } catch (err) {
    logger.error('Error handling decision submission', { error: err.message, teamId, userId });
  }
}

async function handleFindDecision({ command, respond }) {
  const { team_id: teamId, user_id: userId, text: query } = command;

  if (!query || query.trim().length === 0) {
    // Show recent decisions
    const recentDecisions = await models.decisions.getByTeam(teamId, { limit: 10 });

    if (recentDecisions.length === 0) {
      await respond({
        response_type: 'ephemeral',
        text: ':clipboard: No decisions logged yet. Use `/decision` to log one.',
      });
      return;
    }

    const blocks = [
      { type: 'header', text: { type: 'plain_text', text: ':clipboard: Recent Decisions' } },
      { type: 'divider' },
    ];

    for (const d of recentDecisions.slice(0, 5)) {
      const impactEmoji = { low: ':small_blue_diamond:', medium: ':large_blue_diamond:', high: ':red_circle:', critical: ':rotating_light:' };
      blocks.push({
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `${impactEmoji[d.impact_level] || ''} *${d.title}*\n${d.description.substring(0, 150)}${d.description.length > 150 ? '...' : ''}\n_${d.category} • by @${d.logged_by_user_name} • ${new Date(d.created_at).toLocaleDateString()}_`,
        },
      });
    }

    await respond({ response_type: 'ephemeral', blocks });
    return;
  }

  await respond({
    response_type: 'ephemeral',
    text: `:mag: Searching decisions for "${query}"...`,
  });

  try {
    await models.analytics.track(teamId, userId, 'search', 'decision', { query });

    const results = await vector.querySimilar(teamId, query, {
      topK: 10,
      filter: { type: { $eq: 'decision' } },
    });

    if (results.length === 0) {
      await respond({
        response_type: 'ephemeral',
        text: `:mag: No decisions found matching "${query}".`,
      });
      return;
    }

    const blocks = [
      { type: 'header', text: { type: 'plain_text', text: `:clipboard: Decisions: "${query}"` } },
      { type: 'divider' },
    ];

    for (const r of results.slice(0, 5)) {
      const meta = r.metadata;
      const impactEmoji = { low: ':small_blue_diamond:', medium: ':large_blue_diamond:', high: ':red_circle:', critical: ':rotating_light:' };
      blocks.push({
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: `${impactEmoji[meta.impact_level] || ''} *${meta.title}* (${Math.round(r.score * 100)}% match)\n${meta.description || ''}\n_${meta.category} • by @${meta.user_name} • ${meta.timestamp ? new Date(meta.timestamp).toLocaleDateString() : ''}_`,
        },
      });
    }

    await respond({ response_type: 'ephemeral', blocks });
  } catch (err) {
    logger.error('Error handling /find-decision', { error: err.message, teamId });
    await respond({
      response_type: 'ephemeral',
      text: ':warning: Sorry, I encountered an error searching decisions.',
    });
  }
}

module.exports = { handleDecisionSubmission, handleFindDecision };

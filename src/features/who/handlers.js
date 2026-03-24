const vector = require('../../services/vector');
const ai = require('../../services/ai');
const models = require('../../models');
const logger = require('../../services/logger');

async function handleWho({ command, respond }) {
  const { team_id: teamId, user_id: userId, text: topic } = command;

  if (!topic || topic.trim().length === 0) {
    await respond({
      response_type: 'ephemeral',
      text: ':busts_in_silhouette: Please provide a topic. Usage: `/who kubernetes` or `/who frontend testing`',
    });
    return;
  }

  await respond({
    response_type: 'ephemeral',
    text: `:mag: Finding experts on "${topic}"...`,
  });

  try {
    await models.analytics.track(teamId, userId, 'search', 'who', { topic });

    // Get messages related to this topic, grouped by user
    const userMessages = await vector.queryExpertMessages(teamId, topic, { topK: 50 });

    if (userMessages.length === 0) {
      await respond({
        response_type: 'ephemeral',
        text: `:thinking_face: I couldn't find anyone with clear expertise on "${topic}" yet. The knowledge base may still be building up.`,
      });
      return;
    }

    // Prepare data for AI analysis
    const analysisInput = userMessages.slice(0, 10).map((u) => ({
      user_name: u.user_name,
      message_count: u.messages.length,
      sample_messages: u.messages.slice(0, 5).map((m) => m.text),
    }));

    // AI analyzes expertise signals
    const experts = await ai.analyzeExpertise(topic, analysisInput);

    if (!experts || experts.length === 0) {
      await respond({
        response_type: 'ephemeral',
        text: `:thinking_face: I found some messages about "${topic}" but couldn't determine clear experts. Try a more specific topic.`,
      });
      return;
    }

    // Build expert cards
    const expertBlocks = experts.slice(0, 5).flatMap((expert, i) => {
      const confidenceBar = getConfidenceBar(expert.confidence_score);
      const signals = expert.key_signals?.map((s) => `• ${s}`).join('\n') || '';

      return [
        {
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: `*${i + 1}. @${expert.user_name}* ${confidenceBar}\n${expert.expertise_summary}`,
          },
        },
        ...(signals ? [{
          type: 'context',
          elements: [{ type: 'mrkdwn', text: `*Signals:*\n${signals}` }],
        }] : []),
      ];
    });

    await models.analytics.track(teamId, userId, 'search_success', 'who', {
      topic,
      expert_count: experts.length,
    });

    await respond({
      response_type: 'ephemeral',
      blocks: [
        {
          type: 'header',
          text: { type: 'plain_text', text: `:busts_in_silhouette: Experts on "${topic}"` },
        },
        { type: 'divider' },
        ...expertBlocks,
        { type: 'divider' },
        {
          type: 'context',
          elements: [{
            type: 'mrkdwn',
            text: `Based on analysis of workspace message history • Confidence scores reflect expertise signals`,
          }],
        },
      ],
    });
  } catch (err) {
    logger.error('Error handling /who', { error: err.message, teamId, userId });
    await respond({
      response_type: 'ephemeral',
      text: ':warning: Sorry, I encountered an error while searching for experts. Please try again.',
    });
  }
}

function getConfidenceBar(score) {
  const filled = Math.round(score * 5);
  const empty = 5 - filled;
  return ':large_green_circle:'.repeat(filled) + ':white_circle:'.repeat(empty) + ` (${Math.round(score * 100)}%)`;
}

module.exports = { handleWho };

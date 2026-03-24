const models = require('../models');
const logger = require('../services/logger');

function register(app) {
  app.event('app_home_opened', async ({ event, client }) => {
    if (event.tab !== 'home') return;

    const teamId = event.view?.team_id;
    const userId = event.user;

    try {
      // Get team_id from auth if not available
      let resolvedTeamId = teamId;
      if (!resolvedTeamId) {
        const authResult = await client.auth.test();
        resolvedTeamId = authResult.team_id;
      }

      const blocks = await buildHomeBlocks(resolvedTeamId, userId);

      await client.views.publish({
        user_id: userId,
        view: {
          type: 'home',
          blocks,
        },
      });
    } catch (err) {
      logger.error('Error publishing home tab', { error: err.message, userId });
    }
  });
}

async function buildHomeBlocks(teamId, userId) {
  const blocks = [];

  // Header
  blocks.push(
    {
      type: 'header',
      text: { type: 'plain_text', text: ':brain: SlackBrain Dashboard' },
    },
    {
      type: 'context',
      elements: [{
        type: 'mrkdwn',
        text: 'Your workspace\'s organizational knowledge & memory system',
      }],
    },
    { type: 'divider' }
  );

  // Quick Stats
  try {
    const stats = await models.analytics.getDashboardStats(teamId);
    blocks.push(
      {
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: ':bar_chart: *Overview*',
        },
      },
      {
        type: 'section',
        fields: [
          { type: 'mrkdwn', text: `*Messages Indexed:*\n${Number(stats.indexed_messages || 0).toLocaleString()}` },
          { type: 'mrkdwn', text: `*Knowledge Items:*\n${Number(stats.knowledge_items || 0).toLocaleString()}` },
          { type: 'mrkdwn', text: `*Decisions Logged:*\n${Number(stats.decisions || 0).toLocaleString()}` },
          { type: 'mrkdwn', text: `*Briefings Generated:*\n${Number(stats.briefings || 0).toLocaleString()}` },
          { type: 'mrkdwn', text: `*Total Searches:*\n${Number(stats.total_searches || 0).toLocaleString()}` },
          { type: 'mrkdwn', text: `*Active Users (7d):*\n${Number(stats.active_users_7d || 0).toLocaleString()}` },
        ],
      },
      { type: 'divider' }
    );
  } catch (err) {
    logger.warn('Could not fetch dashboard stats', { error: err.message });
  }

  // Knowledge Search section
  blocks.push(
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: ':mag: *Knowledge Search*\nUse `/ask` to search your workspace\'s collective knowledge. AI-powered answers with source attribution.',
      },
    },
    {
      type: 'actions',
      elements: [{
        type: 'button',
        text: { type: 'plain_text', text: 'Search Knowledge' },
        action_id: 'home_search_knowledge',
        style: 'primary',
      }],
    },
    { type: 'divider' }
  );

  // Expert Finder section
  blocks.push(
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: ':busts_in_silhouette: *Expert Finder*\nUse `/who` to find internal experts on any topic based on message history analysis.',
      },
    },
    { type: 'divider' }
  );

  // Knowledge Base section
  try {
    const knowledgeStats = await models.knowledge.getStats(teamId);
    const recentKnowledge = await models.knowledge.getByTeam(teamId, { limit: 3 });

    blocks.push({
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `:books: *Knowledge Base* (${Number(knowledgeStats.total_items || 0)} items captured by ${Number(knowledgeStats.total_contributors || 0)} contributors)`,
      },
    });

    if (recentKnowledge.length > 0) {
      for (const item of recentKnowledge) {
        blocks.push({
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: `*${item.title}*\n_${item.category} • ${item.knowledge_type} • by @${item.author_user_name}_`,
          },
        });
      }
    } else {
      blocks.push({
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: '_No knowledge items captured yet. React to messages with :books: to start capturing!_',
        },
      });
    }

    blocks.push({ type: 'divider' });
  } catch (err) {
    logger.warn('Could not fetch knowledge stats', { error: err.message });
  }

  // Decisions section
  try {
    const decisionStats = await models.decisions.getStats(teamId);
    const recentDecisions = await models.decisions.getByTeam(teamId, { limit: 3 });

    blocks.push({
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `:clipboard: *Decision Log* (${Number(decisionStats.total_decisions || 0)} decisions)`,
      },
    });

    if (recentDecisions.length > 0) {
      for (const d of recentDecisions) {
        const impactEmoji = { low: ':small_blue_diamond:', medium: ':large_blue_diamond:', high: ':red_circle:', critical: ':rotating_light:' };
        blocks.push({
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: `${impactEmoji[d.impact_level] || ''} *${d.title}*\n_${d.category} • by @${d.logged_by_user_name} • ${new Date(d.created_at).toLocaleDateString()}_`,
          },
        });
      }
    } else {
      blocks.push({
        type: 'section',
        text: {
          type: 'mrkdwn',
          text: '_No decisions logged yet. Use `/decision` to start logging._',
        },
      });
    }

    blocks.push({ type: 'divider' });
  } catch (err) {
    logger.warn('Could not fetch decision stats', { error: err.message });
  }

  // Briefings section
  try {
    const userBriefings = await models.briefings.getByUser(teamId, userId);
    blocks.push({
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `:page_facing_up: *Your Briefings* (${userBriefings.length} total)`,
      },
    });

    if (userBriefings.length > 0) {
      for (const b of userBriefings.slice(0, 3)) {
        blocks.push({
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: `*#${b.channel_name}* - ${new Date(b.created_at).toLocaleDateString()}\n_${b.message_count_analyzed} messages analyzed${b.is_update ? ' (update)' : ''}_`,
          },
        });
      }
    }

    blocks.push({ type: 'divider' });
  } catch (err) {
    logger.warn('Could not fetch briefings', { error: err.message });
  }

  // Digest section
  try {
    const digestPrefs = await models.digests.getPreferences(teamId, userId);
    blocks.push({
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `:newspaper: *Daily Digest*\nStatus: ${digestPrefs?.enabled ? ':white_check_mark: Enabled' : ':no_bell: Not configured'}${digestPrefs?.delivery_hour !== undefined ? ` • Delivery at ${digestPrefs.delivery_hour}:00` : ''}`,
      },
    });

    blocks.push(
      {
        type: 'actions',
        elements: [
          {
            type: 'button',
            text: { type: 'plain_text', text: digestPrefs?.enabled ? 'Get Digest Now' : 'Enable Digest' },
            action_id: digestPrefs?.enabled ? 'home_digest_now' : 'home_digest_enable',
            style: 'primary',
          },
        ],
      },
      { type: 'divider' }
    );
  } catch (err) {
    logger.warn('Could not fetch digest prefs', { error: err.message });
  }

  // Quick Commands Reference
  blocks.push(
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: ':zap: *Quick Commands*',
      },
    },
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: '`/ask [question]` - Search workspace knowledge\n`/who [topic]` - Find experts\n`/know [query]` - Search knowledge base\n`/decision` - Log a decision\n`/find-decision [query]` - Search decisions\n`/context @person #channel` - Generate briefing\n`/context-update @person #channel` - Incremental update\n`/digest [on|off|now|time]` - Manage daily digest',
      },
    }
  );

  return blocks;
}

function registerActions(app) {
  app.action('home_search_knowledge', async ({ ack, body, client }) => {
    await ack();
    // Open a modal for searching
    await client.views.open({
      trigger_id: body.trigger_id,
      view: {
        type: 'modal',
        callback_id: 'home_search_modal',
        title: { type: 'plain_text', text: 'Search Knowledge' },
        submit: { type: 'plain_text', text: 'Search' },
        blocks: [
          {
            type: 'input',
            block_id: 'query_block',
            element: {
              type: 'plain_text_input',
              action_id: 'query',
              placeholder: { type: 'plain_text', text: 'Type your question...' },
            },
            label: { type: 'plain_text', text: 'Question' },
          },
        ],
      },
    });
  });

  app.action('home_digest_now', async ({ ack, body }) => {
    await ack();
    const { addJob } = require('../jobs/queue');
    await addJob('generateDigest', {
      teamId: body.team?.id,
      userId: body.user?.id,
      onDemand: true,
    });
  });

  app.action('home_digest_enable', async ({ ack, body }) => {
    await ack();
    const config = require('../config');
    await models.digests.upsertPreferences(body.team?.id, body.user?.id, {
      enabled: true,
      delivery_hour: config.features.defaultDigestHour,
      timezone: config.features.defaultDigestTimezone,
    });
  });
}

module.exports = { register, registerActions };

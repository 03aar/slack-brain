const config = require('../../config');
const ai = require('../../services/ai');
const vector = require('../../services/vector');
const models = require('../../models');
const logger = require('../../services/logger');

async function handleReactionAdded({ event, client }) {
  const { reaction, user: userId, item } = event;
  const tribalEmoji = config.features.tribalEmoji;

  // Only process the configured tribal emoji
  if (reaction !== tribalEmoji) return;
  if (item.type !== 'message') return;

  const teamId = event.item_user; // We need to get team_id from context
  const channelId = item.channel;
  const messageTs = item.ts;

  try {
    // Fetch the message
    const result = await client.conversations.history({
      channel: channelId,
      latest: messageTs,
      limit: 1,
      inclusive: true,
    });

    if (!result.messages || result.messages.length === 0) return;

    const message = result.messages[0];
    if (!message.text || message.text.trim().length === 0) return;

    // Fetch thread context if it's part of a thread
    let threadContext = '';
    if (message.thread_ts) {
      const threadResult = await client.conversations.replies({
        channel: channelId,
        ts: message.thread_ts,
        limit: 20,
      });
      if (threadResult.messages) {
        threadContext = threadResult.messages
          .map((m) => m.text)
          .join('\n---\n');
      }
    }

    // Get channel info
    const channelInfo = await client.conversations.info({ channel: channelId });
    const channelName = channelInfo.channel?.name || 'unknown';

    // Get author info
    const authorInfo = await client.users.info({ user: message.user });
    const authorName = authorInfo.user?.real_name || authorInfo.user?.name || 'unknown';

    // Get reactor info
    const reactorInfo = await client.users.info({ user: userId });
    const reactorName = reactorInfo.user?.real_name || reactorInfo.user?.name || 'unknown';

    // AI categorization
    const categorization = await ai.categorizeKnowledge(message.text, threadContext);

    // Get permalink
    const permalinkResult = await client.chat.getPermalink({
      channel: channelId,
      message_ts: messageTs,
    });

    // Store vector embedding
    const embeddingText = `${categorization.title}: ${categorization.summary} ${categorization.tags.join(' ')}`;
    const embedding = await vector.generateEmbedding(embeddingText);
    const vectorId = `knowledge_${channelId}_${messageTs}`;

    // Get team_id from auth
    const authResult = await client.auth.test();
    const teamIdResolved = authResult.team_id;

    await vector.upsertMessages(teamIdResolved, [{
      id: vectorId,
      values: embedding,
      metadata: {
        type: 'knowledge',
        title: categorization.title,
        summary: categorization.summary,
        category: categorization.category,
        knowledge_type: categorization.knowledge_type,
        tags: categorization.tags.join(','),
        channel_name: channelName,
        user_name: authorName,
        original_text: message.text.substring(0, 1000),
      },
    }]);

    // Save to database
    const knowledgeItem = await models.knowledge.create({
      team_id: teamIdResolved,
      message_ts: messageTs,
      channel_id: channelId,
      channel_name: channelName,
      author_user_id: message.user,
      author_user_name: authorName,
      captured_by_user_id: userId,
      captured_by_user_name: reactorName,
      original_text: message.text,
      thread_context: threadContext,
      title: categorization.title,
      summary: categorization.summary,
      category: categorization.category,
      knowledge_type: categorization.knowledge_type,
      tags: categorization.tags,
      key_takeaway: categorization.key_takeaway,
      permalink: permalinkResult.permalink,
      vector_id: vectorId,
    });

    // Send ephemeral confirmation to the reactor
    await client.chat.postEphemeral({
      channel: channelId,
      user: userId,
      blocks: [
        {
          type: 'header',
          text: { type: 'plain_text', text: ':books: Knowledge Captured!' },
        },
        {
          type: 'section',
          text: {
            type: 'mrkdwn',
            text: `*Title:* ${categorization.title}\n*Category:* ${categorization.category} • *Type:* ${categorization.knowledge_type}\n*Tags:* ${categorization.tags.join(', ')}\n\n*Summary:* ${categorization.summary}`,
          },
        },
        {
          type: 'actions',
          elements: [
            {
              type: 'button',
              text: { type: 'plain_text', text: ':pencil2: Edit' },
              action_id: 'tribal_edit',
              value: String(knowledgeItem.id),
            },
            {
              type: 'button',
              text: { type: 'plain_text', text: ':white_check_mark: Looks good' },
              action_id: 'tribal_confirm',
              value: String(knowledgeItem.id),
            },
          ],
        },
      ],
    });

    await models.analytics.track(teamIdResolved, userId, 'capture', 'tribal', {
      category: categorization.category,
      knowledge_type: categorization.knowledge_type,
    });

    logger.info('Knowledge captured', {
      teamId: teamIdResolved,
      knowledgeId: knowledgeItem.id,
      category: categorization.category,
    });
  } catch (err) {
    logger.error('Error capturing knowledge', { error: err.message, channelId, messageTs });
  }
}

async function handleReactionRemoved({ event }) {
  // Log removal but don't delete knowledge (it's already curated)
  const { reaction } = event;
  if (reaction !== config.features.tribalEmoji) return;
  logger.info('Tribal emoji removed', { event });
}

function registerActions(app) {
  app.action('tribal_edit', async ({ ack, body, client }) => {
    await ack();
    const knowledgeId = body.actions[0].value;
    const item = await models.knowledge.getById(knowledgeId);
    if (!item) return;

    await client.views.open({
      trigger_id: body.trigger_id,
      view: {
        type: 'modal',
        callback_id: 'tribal_edit_modal',
        private_metadata: knowledgeId,
        title: { type: 'plain_text', text: 'Edit Knowledge Item' },
        submit: { type: 'plain_text', text: 'Save' },
        blocks: [
          {
            type: 'input',
            block_id: 'title_block',
            element: {
              type: 'plain_text_input',
              action_id: 'title',
              initial_value: item.title,
            },
            label: { type: 'plain_text', text: 'Title' },
          },
          {
            type: 'input',
            block_id: 'summary_block',
            element: {
              type: 'plain_text_input',
              action_id: 'summary',
              multiline: true,
              initial_value: item.summary,
            },
            label: { type: 'plain_text', text: 'Summary' },
          },
          {
            type: 'input',
            block_id: 'category_block',
            element: {
              type: 'static_select',
              action_id: 'category',
              initial_option: {
                text: { type: 'plain_text', text: item.category },
                value: item.category,
              },
              options: [
                'Engineering', 'Product', 'Design', 'Operations',
                'HR', 'Sales', 'Marketing', 'Finance', 'General',
              ].map((c) => ({
                text: { type: 'plain_text', text: c },
                value: c,
              })),
            },
            label: { type: 'plain_text', text: 'Category' },
          },
          {
            type: 'input',
            block_id: 'type_block',
            element: {
              type: 'static_select',
              action_id: 'knowledge_type',
              initial_option: {
                text: { type: 'plain_text', text: item.knowledge_type },
                value: item.knowledge_type,
              },
              options: [
                'How-To', 'Explanation', 'Best Practice', 'Gotcha', 'Reference',
              ].map((t) => ({
                text: { type: 'plain_text', text: t },
                value: t,
              })),
            },
            label: { type: 'plain_text', text: 'Knowledge Type' },
          },
          {
            type: 'input',
            block_id: 'tags_block',
            element: {
              type: 'plain_text_input',
              action_id: 'tags',
              initial_value: (item.tags || []).join(', '),
            },
            label: { type: 'plain_text', text: 'Tags (comma-separated)' },
          },
        ],
      },
    });
  });

  app.action('tribal_confirm', async ({ ack }) => {
    await ack();
    // No action needed - knowledge is already saved
  });

  app.view('tribal_edit_modal', async ({ ack, view }) => {
    await ack();
    const knowledgeId = view.private_metadata;
    const values = view.state.values;

    const updates = {
      title: values.title_block.title.value,
      summary: values.summary_block.summary.value,
      category: values.category_block.category.selected_option.value,
      knowledge_type: values.type_block.knowledge_type.selected_option.value,
      tags: values.tags_block.tags.value.split(',').map((t) => t.trim()).filter(Boolean),
    };

    const db = require('../../config/database');
    await db.query(
      `UPDATE knowledge_items SET title = $1, summary = $2, category = $3, knowledge_type = $4, tags = $5, updated_at = NOW()
       WHERE id = $6`,
      [updates.title, updates.summary, updates.category, updates.knowledge_type, updates.tags, knowledgeId]
    );
  });
}

module.exports = { handleReactionAdded, handleReactionRemoved, registerActions };

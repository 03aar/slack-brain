const { WebClient } = require('@slack/web-api');
const vector = require('../services/vector');
const models = require('../models');
const logger = require('../services/logger');

/**
 * Index messages from a channel into the vector database.
 * Called by the job queue worker.
 */
async function processIndexing({ teamId, channelId, channelName, oldest }) {
  const workspace = await models.workspaces.get(teamId);
  if (!workspace) throw new Error(`Workspace ${teamId} not found`);

  const client = new WebClient(workspace.bot_token);

  // Track indexing state
  await models.indexingState.upsert(teamId, channelId, {
    last_indexed_ts: null,
    message_count: 0,
    status: 'indexing',
  });

  let cursor;
  let totalIndexed = 0;
  let lastTs;

  try {
    do {
      const options = {
        channel: channelId,
        limit: 100,
        cursor,
      };

      if (oldest) {
        options.oldest = oldest;
      }

      const result = await client.conversations.history(options);
      const messages = result.messages || [];

      if (messages.length === 0) break;

      // Prepare vectors
      const vectors = [];
      for (const msg of messages) {
        if (!msg.text || msg.text.trim().length === 0) continue;
        if (msg.subtype === 'channel_join' || msg.subtype === 'channel_leave') continue;
        if (msg.subtype === 'bot_message' && !msg.text) continue;

        // Get user info (cached per batch)
        let userName = msg.user || 'unknown';
        try {
          const userInfo = await client.users.info({ user: msg.user });
          userName = userInfo.user?.real_name || userInfo.user?.name || msg.user;
        } catch {
          // User might be deactivated
        }

        const permalink = await getPermalink(client, channelId, msg.ts);

        // Check for code blocks and links
        const hasCode = msg.text.includes('```') || msg.text.includes('`');
        const hasLinks = /https?:\/\//.test(msg.text);

        const messageTimestamp = new Date(parseFloat(msg.ts) * 1000);

        // Save to PostgreSQL
        await models.messages.upsert({
          team_id: teamId,
          channel_id: channelId,
          channel_name: channelName,
          message_ts: msg.ts,
          thread_ts: msg.thread_ts,
          user_id: msg.user,
          user_name: userName,
          text: msg.text,
          permalink,
          has_links: hasLinks,
          has_code: hasCode,
          reaction_count: (msg.reactions || []).reduce((sum, r) => sum + r.count, 0),
          reply_count: msg.reply_count || 0,
          created_at: messageTimestamp,
        });

        // Generate embedding
        const embeddingText = `${channelName}: ${userName}: ${msg.text}`;
        const embedding = await vector.generateEmbedding(embeddingText);

        vectors.push({
          id: `msg_${channelId}_${msg.ts}`,
          values: embedding,
          metadata: {
            type: 'message',
            team_id: teamId,
            channel_id: channelId,
            channel_name: channelName,
            message_ts: msg.ts,
            user_id: msg.user,
            user_name: userName,
            text: msg.text.substring(0, 1000),
            permalink: permalink || '',
            timestamp: messageTimestamp.toISOString(),
            has_code: hasCode,
            has_links: hasLinks,
            reaction_count: (msg.reactions || []).reduce((sum, r) => sum + r.count, 0),
            reply_count: msg.reply_count || 0,
          },
        });

        lastTs = msg.ts;
        totalIndexed++;
      }

      // Upsert batch to Pinecone
      if (vectors.length > 0) {
        await vector.upsertMessages(teamId, vectors);
      }

      cursor = result.response_metadata?.next_cursor;

      // Rate limiting - be respectful of Slack API limits
      await sleep(1200);
    } while (cursor);

    // Update indexing state
    await models.indexingState.upsert(teamId, channelId, {
      last_indexed_ts: lastTs,
      message_count: totalIndexed,
      status: 'completed',
    });

    logger.info('Channel indexing completed', { teamId, channelId, channelName, totalIndexed });
  } catch (err) {
    await models.indexingState.upsert(teamId, channelId, {
      last_indexed_ts: lastTs,
      message_count: totalIndexed,
      status: 'error',
    });
    throw err;
  }
}

/**
 * Index a single new message (called from event handler)
 */
async function indexSingleMessage({ teamId, channelId, channelName, message, userName, permalink }) {
  try {
    const messageTimestamp = new Date(parseFloat(message.ts) * 1000);

    // Save to PostgreSQL
    await models.messages.upsert({
      team_id: teamId,
      channel_id: channelId,
      channel_name: channelName,
      message_ts: message.ts,
      thread_ts: message.thread_ts,
      user_id: message.user,
      user_name: userName,
      text: message.text,
      permalink,
      has_links: /https?:\/\//.test(message.text || ''),
      has_code: (message.text || '').includes('```') || (message.text || '').includes('`'),
      reaction_count: 0,
      reply_count: 0,
      created_at: messageTimestamp,
    });

    // Generate and upsert vector
    const embeddingText = `${channelName}: ${userName}: ${message.text}`;
    const embedding = await vector.generateEmbedding(embeddingText);

    await vector.upsertMessages(teamId, [{
      id: `msg_${channelId}_${message.ts}`,
      values: embedding,
      metadata: {
        type: 'message',
        team_id: teamId,
        channel_id: channelId,
        channel_name: channelName,
        message_ts: message.ts,
        user_id: message.user,
        user_name: userName,
        text: (message.text || '').substring(0, 1000),
        permalink: permalink || '',
        timestamp: messageTimestamp.toISOString(),
      },
    }]);
  } catch (err) {
    logger.error('Error indexing single message', { error: err.message, channelId, ts: message.ts });
  }
}

async function getPermalink(client, channel, messageTs) {
  try {
    const result = await client.chat.getPermalink({ channel, message_ts: messageTs });
    return result.permalink;
  } catch {
    return null;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

module.exports = { processIndexing, indexSingleMessage };

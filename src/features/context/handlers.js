const ai = require('../../services/ai');
const models = require('../../models');
const logger = require('../../services/logger');
const { addJob } = require('../../jobs/queue');

async function handleContext({ command, respond, client }) {
  const { team_id: teamId, user_id: userId, text } = command;

  // Parse @person #channel from text
  const userMatch = text.match(/<@([A-Z0-9]+)(?:\|[^>]*)?>/);
  const channelMatch = text.match(/<#([A-Z0-9]+)(?:\|[^>]*)?>/);

  if (!userMatch || !channelMatch) {
    await respond({
      response_type: 'ephemeral',
      text: ':page_facing_up: Usage: `/context @person #channel`\nExample: `/context @jane #engineering`',
    });
    return;
  }

  const targetUserId = userMatch[1];
  const channelId = channelMatch[1];

  await respond({
    response_type: 'ephemeral',
    text: ':brain: Generating briefing... This may take a minute for large channels.',
  });

  try {
    // Queue the briefing generation as a background job
    await addJob('generateBriefing', {
      teamId,
      requestedByUserId: userId,
      targetUserId,
      channelId,
      isUpdate: false,
    });

    await models.analytics.track(teamId, userId, 'generate', 'context', {
      target_user: targetUserId,
      channel: channelId,
    });
  } catch (err) {
    logger.error('Error handling /context', { error: err.message, teamId });
    await respond({
      response_type: 'ephemeral',
      text: ':warning: Sorry, I encountered an error generating the briefing. Please try again.',
    });
  }
}

async function handleContextUpdate({ command, respond, client }) {
  const { team_id: teamId, user_id: userId, text } = command;

  const userMatch = text.match(/<@([A-Z0-9]+)(?:\|[^>]*)?>/);
  const channelMatch = text.match(/<#([A-Z0-9]+)(?:\|[^>]*)?>/);

  if (!userMatch || !channelMatch) {
    await respond({
      response_type: 'ephemeral',
      text: ':page_facing_up: Usage: `/context-update @person #channel`',
    });
    return;
  }

  const targetUserId = userMatch[1];
  const channelId = channelMatch[1];

  // Check if a previous briefing exists
  const lastBriefing = await models.briefings.getLatest(teamId, targetUserId, channelId);
  if (!lastBriefing) {
    await respond({
      response_type: 'ephemeral',
      text: ':warning: No previous briefing found. Use `/context @person #channel` first to generate an initial briefing.',
    });
    return;
  }

  await respond({
    response_type: 'ephemeral',
    text: ':brain: Generating incremental update since last briefing...',
  });

  try {
    await addJob('generateBriefing', {
      teamId,
      requestedByUserId: userId,
      targetUserId,
      channelId,
      isUpdate: true,
      sinceTimestamp: lastBriefing.created_at,
    });

    await models.analytics.track(teamId, userId, 'update', 'context', {
      target_user: targetUserId,
      channel: channelId,
    });
  } catch (err) {
    logger.error('Error handling /context-update', { error: err.message, teamId });
    await respond({
      response_type: 'ephemeral',
      text: ':warning: Sorry, I encountered an error. Please try again.',
    });
  }
}

/**
 * Process briefing generation (called by job worker)
 */
async function processBriefing({ teamId, requestedByUserId, targetUserId, channelId, isUpdate, sinceTimestamp }) {
  const db = require('../../config/database');

  // Get workspace for bot token
  const workspace = await models.workspaces.get(teamId);
  if (!workspace) throw new Error(`Workspace ${teamId} not found`);

  const { WebClient } = require('@slack/web-api');
  const client = new WebClient(workspace.bot_token);

  // Get channel info
  const channelInfo = await client.conversations.info({ channel: channelId });
  const channelName = channelInfo.channel?.name || 'unknown';

  // Get target user info
  const targetUserInfo = await client.users.info({ user: targetUserId });
  const targetUserName = targetUserInfo.user?.real_name || targetUserInfo.user?.name || 'unknown';

  // Fetch channel history
  const options = {
    channel: channelId,
    limit: 200,
  };

  if (isUpdate && sinceTimestamp) {
    options.oldest = String(new Date(sinceTimestamp).getTime() / 1000);
  }

  const history = await client.conversations.history(options);
  const messages = history.messages || [];

  if (messages.length === 0) {
    await client.chat.postMessage({
      channel: targetUserId,
      text: `:page_facing_up: No ${isUpdate ? 'new' : ''} messages found in #${channelName} ${isUpdate ? 'since your last briefing' : ''}.`,
    });
    return;
  }

  // Enrich messages with user names
  const userCache = {};
  const enrichedMessages = [];

  for (const msg of messages.reverse()) {
    if (msg.subtype === 'channel_join' || msg.subtype === 'channel_leave') continue;
    if (!msg.user) continue;

    if (!userCache[msg.user]) {
      try {
        const info = await client.users.info({ user: msg.user });
        userCache[msg.user] = info.user?.real_name || info.user?.name || msg.user;
      } catch {
        userCache[msg.user] = msg.user;
      }
    }

    enrichedMessages.push({
      user_name: userCache[msg.user],
      text: msg.text || '',
      timestamp: new Date(parseFloat(msg.ts) * 1000).toISOString(),
    });
  }

  // Get channel members
  const membersResult = await client.conversations.members({ channel: channelId });
  const members = [];
  for (const memberId of (membersResult.members || []).slice(0, 20)) {
    if (!userCache[memberId]) {
      try {
        const info = await client.users.info({ user: memberId });
        userCache[memberId] = info.user?.real_name || info.user?.name || memberId;
      } catch {
        userCache[memberId] = memberId;
      }
    }
    members.push({ name: userCache[memberId], title: '' });
  }

  // Generate briefing via AI
  const briefingText = await ai.generateBriefing(channelName, enrichedMessages, members);

  // Save to database
  await models.briefings.create({
    team_id: teamId,
    target_user_id: targetUserId,
    target_user_name: targetUserName,
    channel_id: channelId,
    channel_name: channelName,
    briefing_text: briefingText,
    generated_by_user_id: requestedByUserId,
    message_count_analyzed: enrichedMessages.length,
    time_range_start: enrichedMessages[0]?.timestamp ? new Date(enrichedMessages[0].timestamp) : null,
    time_range_end: enrichedMessages[enrichedMessages.length - 1]?.timestamp ? new Date(enrichedMessages[enrichedMessages.length - 1].timestamp) : null,
    is_update: isUpdate,
  });

  // Send briefing as DM
  const header = isUpdate
    ? `:page_facing_up: *Update for #${channelName}* (since your last briefing)`
    : `:page_facing_up: *Briefing for #${channelName}*`;

  await client.chat.postMessage({
    channel: targetUserId,
    blocks: [
      { type: 'header', text: { type: 'plain_text', text: isUpdate ? `Update: #${channelName}` : `Briefing: #${channelName}` } },
      { type: 'section', text: { type: 'mrkdwn', text: `_Generated for <@${targetUserId}> by <@${requestedByUserId}> • ${enrichedMessages.length} messages analyzed_` } },
      { type: 'divider' },
      { type: 'section', text: { type: 'mrkdwn', text: briefingText } },
    ],
    text: header,
  });

  // Notify the requester
  if (requestedByUserId !== targetUserId) {
    await client.chat.postMessage({
      channel: requestedByUserId,
      text: `:white_check_mark: Briefing for <@${targetUserId}> on #${channelName} has been delivered!`,
    });
  }
}

module.exports = { handleContext, handleContextUpdate, processBriefing };

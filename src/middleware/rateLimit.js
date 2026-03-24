const config = require('../config');
const logger = require('../services/logger');

// In-memory rate limit store (use Redis in production for multi-instance)
const requestCounts = new Map();

function getRateLimitKey(teamId, userId, feature) {
  return `${teamId}:${userId}:${feature}`;
}

function cleanupExpired() {
  const now = Date.now();
  for (const [key, data] of requestCounts) {
    if (now - data.windowStart > 3600000) {
      requestCounts.delete(key);
    }
  }
}

// Run cleanup every 10 minutes
setInterval(cleanupExpired, 600000);

function rateLimitMiddleware(feature) {
  return async ({ command, event, next, respond }) => {
    const teamId = command?.team_id || event?.team;
    const userId = command?.user_id || event?.user;

    if (!teamId || !userId) {
      await next();
      return;
    }

    const key = getRateLimitKey(teamId, userId, feature);
    const now = Date.now();

    let data = requestCounts.get(key);
    if (!data || now - data.windowStart > 60000) {
      data = { windowStart: now, count: 0, hourCount: 0, hourStart: now };
      requestCounts.set(key, data);
    }

    // Reset hour counter if needed
    if (now - data.hourStart > 3600000) {
      data.hourStart = now;
      data.hourCount = 0;
    }

    data.count++;
    data.hourCount++;

    const { maxRequestsPerMinute, maxRequestsPerHour } = config.rateLimit;

    if (data.count > maxRequestsPerMinute) {
      logger.warn('Rate limit exceeded (per minute)', { teamId, userId, feature });
      if (respond) {
        await respond({
          response_type: 'ephemeral',
          text: ':hourglass: You\'re making requests too quickly. Please wait a moment and try again.',
        });
      }
      return;
    }

    if (data.hourCount > maxRequestsPerHour) {
      logger.warn('Rate limit exceeded (per hour)', { teamId, userId, feature });
      if (respond) {
        await respond({
          response_type: 'ephemeral',
          text: ':hourglass: You\'ve reached the hourly limit. Please try again later.',
        });
      }
      return;
    }

    await next();
  };
}

module.exports = { rateLimitMiddleware };

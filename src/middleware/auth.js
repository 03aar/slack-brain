const { checkPermission, checkTierFeature } = require('../services/permissions');
const logger = require('../services/logger');

function requirePermission(feature) {
  return async ({ command, event, next, respond }) => {
    const teamId = command?.team_id || event?.team;
    const userId = command?.user_id || event?.user;

    if (!teamId || !userId) {
      await next();
      return;
    }

    // Check role-based permission
    const hasPermission = await checkPermission(teamId, userId, feature);
    if (!hasPermission) {
      logger.warn('Permission denied', { teamId, userId, feature });
      if (respond) {
        await respond({
          response_type: 'ephemeral',
          text: ':lock: You don\'t have permission to use this feature. Contact your workspace admin.',
        });
      }
      return;
    }

    // Check tier-based feature access
    const hasTierAccess = await checkTierFeature(teamId, feature);
    if (!hasTierAccess) {
      if (respond) {
        await respond({
          response_type: 'ephemeral',
          text: ':sparkles: This feature requires an upgrade. Contact your workspace admin to upgrade your plan.',
        });
      }
      return;
    }

    await next();
  };
}

module.exports = { requirePermission };

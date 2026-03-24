const db = require('../config/database');
const logger = require('./logger');

const ROLES = {
  OWNER: 'owner',
  ADMIN: 'admin',
  MEMBER: 'member',
};

const FEATURE_PERMISSIONS = {
  ask: [ROLES.OWNER, ROLES.ADMIN, ROLES.MEMBER],
  who: [ROLES.OWNER, ROLES.ADMIN, ROLES.MEMBER],
  tribal: [ROLES.OWNER, ROLES.ADMIN, ROLES.MEMBER],
  decision: [ROLES.OWNER, ROLES.ADMIN, ROLES.MEMBER],
  context: [ROLES.OWNER, ROLES.ADMIN],
  digest: [ROLES.OWNER, ROLES.ADMIN, ROLES.MEMBER],
  admin_settings: [ROLES.OWNER, ROLES.ADMIN],
  manage_users: [ROLES.OWNER],
};

async function getUserRole(teamId, userId) {
  try {
    const result = await db.query(
      'SELECT role FROM workspace_users WHERE team_id = $1 AND user_id = $2',
      [teamId, userId]
    );
    return result.rows[0]?.role || ROLES.MEMBER;
  } catch (err) {
    logger.error('Error getting user role', { teamId, userId, error: err.message });
    return ROLES.MEMBER;
  }
}

async function checkPermission(teamId, userId, feature) {
  const role = await getUserRole(teamId, userId);
  const allowedRoles = FEATURE_PERMISSIONS[feature];
  if (!allowedRoles) return false;
  return allowedRoles.includes(role);
}

async function getWorkspaceTier(teamId) {
  try {
    const result = await db.query(
      'SELECT tier FROM workspaces WHERE team_id = $1',
      [teamId]
    );
    return result.rows[0]?.tier || 'free';
  } catch (err) {
    logger.error('Error getting workspace tier', { teamId, error: err.message });
    return 'free';
  }
}

async function checkTierFeature(teamId, feature) {
  const tier = await getWorkspaceTier(teamId);

  const tierFeatures = {
    free: ['ask', 'who', 'tribal', 'decision', 'context', 'digest'],
    team: ['ask', 'who', 'tribal', 'decision', 'context', 'digest', 'full_history'],
    enterprise: ['ask', 'who', 'tribal', 'decision', 'context', 'digest', 'full_history', 'private_channels', 'compliance', 'sso', 'api_access'],
  };

  return (tierFeatures[tier] || tierFeatures.free).includes(feature);
}

module.exports = {
  ROLES,
  getUserRole,
  checkPermission,
  getWorkspaceTier,
  checkTierFeature,
};

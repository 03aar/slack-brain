const db = require('../config/database');

// Workspace operations
const workspaces = {
  async upsert(teamId, data) {
    const result = await db.query(
      `INSERT INTO workspaces (team_id, team_name, bot_token, bot_user_id, installed_by)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (team_id) DO UPDATE SET
         team_name = $2, bot_token = $3, bot_user_id = $4, updated_at = NOW()
       RETURNING *`,
      [teamId, data.teamName, data.botToken, data.botUserId, data.installedBy]
    );
    return result.rows[0];
  },

  async get(teamId) {
    const result = await db.query('SELECT * FROM workspaces WHERE team_id = $1', [teamId]);
    return result.rows[0];
  },

  async getAll() {
    const result = await db.query('SELECT * FROM workspaces');
    return result.rows;
  },

  async updateSettings(teamId, settings) {
    const result = await db.query(
      `UPDATE workspaces SET settings = settings || $2::jsonb, updated_at = NOW()
       WHERE team_id = $1 RETURNING *`,
      [teamId, JSON.stringify(settings)]
    );
    return result.rows[0];
  },

  async delete(teamId) {
    await db.query('DELETE FROM workspaces WHERE team_id = $1', [teamId]);
  },
};

// Message indexing operations
const messages = {
  async upsert(data) {
    const result = await db.query(
      `INSERT INTO indexed_messages
       (team_id, channel_id, channel_name, message_ts, thread_ts, user_id, user_name, text, permalink, has_links, has_code, reaction_count, reply_count, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
       ON CONFLICT (team_id, channel_id, message_ts) DO UPDATE SET
         text = $8, reaction_count = $12, reply_count = $13, indexed_at = NOW()
       RETURNING *`,
      [
        data.team_id, data.channel_id, data.channel_name, data.message_ts,
        data.thread_ts, data.user_id, data.user_name, data.text, data.permalink,
        data.has_links, data.has_code, data.reaction_count || 0, data.reply_count || 0,
        data.created_at || new Date(),
      ]
    );
    return result.rows[0];
  },

  async getByChannel(teamId, channelId, limit = 100, offset = 0) {
    const result = await db.query(
      `SELECT * FROM indexed_messages
       WHERE team_id = $1 AND channel_id = $2
       ORDER BY created_at DESC LIMIT $3 OFFSET $4`,
      [teamId, channelId, limit, offset]
    );
    return result.rows;
  },

  async getByUser(teamId, userId, limit = 50) {
    const result = await db.query(
      `SELECT * FROM indexed_messages
       WHERE team_id = $1 AND user_id = $2
       ORDER BY created_at DESC LIMIT $3`,
      [teamId, userId, limit]
    );
    return result.rows;
  },

  async getStats(teamId) {
    const result = await db.query(
      `SELECT COUNT(*) as total_messages,
              COUNT(DISTINCT channel_id) as total_channels,
              COUNT(DISTINCT user_id) as total_users,
              MIN(created_at) as earliest_message,
              MAX(created_at) as latest_message
       FROM indexed_messages WHERE team_id = $1`,
      [teamId]
    );
    return result.rows[0];
  },
};

// Knowledge items operations
const knowledge = {
  async create(data) {
    const result = await db.query(
      `INSERT INTO knowledge_items
       (team_id, message_ts, channel_id, channel_name, author_user_id, author_user_name,
        captured_by_user_id, captured_by_user_name, original_text, thread_context,
        title, summary, category, knowledge_type, tags, key_takeaway, permalink, vector_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18)
       RETURNING *`,
      [
        data.team_id, data.message_ts, data.channel_id, data.channel_name,
        data.author_user_id, data.author_user_name, data.captured_by_user_id,
        data.captured_by_user_name, data.original_text, data.thread_context,
        data.title, data.summary, data.category, data.knowledge_type,
        data.tags, data.key_takeaway, data.permalink, data.vector_id,
      ]
    );
    return result.rows[0];
  },

  async getByTeam(teamId, options = {}) {
    const { category, limit = 50, offset = 0 } = options;
    let queryText = 'SELECT * FROM knowledge_items WHERE team_id = $1';
    const params = [teamId];

    if (category) {
      params.push(category);
      queryText += ` AND category = $${params.length}`;
    }

    queryText += ` ORDER BY created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    params.push(limit, offset);

    const result = await db.query(queryText, params);
    return result.rows;
  },

  async getById(id) {
    const result = await db.query('SELECT * FROM knowledge_items WHERE id = $1', [id]);
    return result.rows[0];
  },

  async incrementView(id) {
    await db.query('UPDATE knowledge_items SET view_count = view_count + 1 WHERE id = $1', [id]);
  },

  async getStats(teamId) {
    const result = await db.query(
      `SELECT COUNT(*) as total_items,
              COUNT(DISTINCT category) as total_categories,
              COUNT(DISTINCT author_user_id) as total_contributors,
              json_agg(DISTINCT category) as categories
       FROM knowledge_items WHERE team_id = $1`,
      [teamId]
    );
    return result.rows[0];
  },
};

// Decision operations
const decisions = {
  async create(data) {
    const result = await db.query(
      `INSERT INTO decisions
       (team_id, title, description, alternatives, reasoning, involved_users,
        category, impact_level, channel_id, channel_name, message_ts,
        logged_by_user_id, logged_by_user_name, vector_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
       RETURNING *`,
      [
        data.team_id, data.title, data.description, data.alternatives,
        data.reasoning, data.involved_users, data.category, data.impact_level,
        data.channel_id, data.channel_name, data.message_ts,
        data.logged_by_user_id, data.logged_by_user_name, data.vector_id,
      ]
    );
    return result.rows[0];
  },

  async getByTeam(teamId, options = {}) {
    const { category, limit = 50, offset = 0 } = options;
    let queryText = 'SELECT * FROM decisions WHERE team_id = $1';
    const params = [teamId];

    if (category) {
      params.push(category);
      queryText += ` AND category = $${params.length}`;
    }

    queryText += ` ORDER BY created_at DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`;
    params.push(limit, offset);

    const result = await db.query(queryText, params);
    return result.rows;
  },

  async getById(id) {
    const result = await db.query('SELECT * FROM decisions WHERE id = $1', [id]);
    return result.rows[0];
  },

  async getStats(teamId) {
    const result = await db.query(
      `SELECT COUNT(*) as total_decisions,
              COUNT(DISTINCT category) as total_categories,
              json_agg(DISTINCT category) as categories
       FROM decisions WHERE team_id = $1`,
      [teamId]
    );
    return result.rows[0];
  },
};

// Briefing operations
const briefings = {
  async create(data) {
    const result = await db.query(
      `INSERT INTO briefings
       (team_id, target_user_id, target_user_name, channel_id, channel_name,
        briefing_text, generated_by_user_id, message_count_analyzed,
        time_range_start, time_range_end, is_update)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       RETURNING *`,
      [
        data.team_id, data.target_user_id, data.target_user_name,
        data.channel_id, data.channel_name, data.briefing_text,
        data.generated_by_user_id, data.message_count_analyzed,
        data.time_range_start, data.time_range_end, data.is_update || false,
      ]
    );
    return result.rows[0];
  },

  async getLatest(teamId, userId, channelId) {
    const result = await db.query(
      `SELECT * FROM briefings
       WHERE team_id = $1 AND target_user_id = $2 AND channel_id = $3
       ORDER BY created_at DESC LIMIT 1`,
      [teamId, userId, channelId]
    );
    return result.rows[0];
  },

  async getByUser(teamId, userId) {
    const result = await db.query(
      `SELECT * FROM briefings WHERE team_id = $1 AND target_user_id = $2
       ORDER BY created_at DESC`,
      [teamId, userId]
    );
    return result.rows;
  },
};

// Digest operations
const digests = {
  async getPreferences(teamId, userId) {
    const result = await db.query(
      'SELECT * FROM digest_preferences WHERE team_id = $1 AND user_id = $2',
      [teamId, userId]
    );
    return result.rows[0];
  },

  async upsertPreferences(teamId, userId, prefs) {
    const result = await db.query(
      `INSERT INTO digest_preferences (team_id, user_id, enabled, delivery_hour, timezone)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (team_id, user_id) DO UPDATE SET
         enabled = $3, delivery_hour = $4, timezone = $5, updated_at = NOW()
       RETURNING *`,
      [teamId, userId, prefs.enabled, prefs.delivery_hour, prefs.timezone]
    );
    return result.rows[0];
  },

  async getActiveDigests(hour) {
    const result = await db.query(
      `SELECT dp.*, w.bot_token FROM digest_preferences dp
       JOIN workspaces w ON w.team_id = dp.team_id
       WHERE dp.enabled = true AND dp.delivery_hour = $1`,
      [hour]
    );
    return result.rows;
  },

  async saveDigest(data) {
    const result = await db.query(
      `INSERT INTO digest_history (team_id, user_id, digest_text, items_included)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [data.team_id, data.user_id, data.digest_text, data.items_included]
    );
    // Update last delivered
    await db.query(
      `UPDATE digest_preferences SET last_delivered_at = NOW()
       WHERE team_id = $1 AND user_id = $2`,
      [data.team_id, data.user_id]
    );
    return result.rows[0];
  },

  async getHistory(teamId, userId, limit = 10) {
    const result = await db.query(
      `SELECT * FROM digest_history WHERE team_id = $1 AND user_id = $2
       ORDER BY delivered_at DESC LIMIT $3`,
      [teamId, userId, limit]
    );
    return result.rows;
  },
};

// Analytics operations
const analytics = {
  async track(teamId, userId, eventType, feature, metadata = {}) {
    await db.query(
      `INSERT INTO analytics_events (team_id, user_id, event_type, feature, metadata)
       VALUES ($1, $2, $3, $4, $5)`,
      [teamId, userId, eventType, feature, JSON.stringify(metadata)]
    );
  },

  async getFeatureStats(teamId, feature, days = 30) {
    const result = await db.query(
      `SELECT event_type, COUNT(*) as count
       FROM analytics_events
       WHERE team_id = $1 AND feature = $2 AND created_at > NOW() - INTERVAL '1 day' * $3
       GROUP BY event_type`,
      [teamId, feature, days]
    );
    return result.rows;
  },

  async getDashboardStats(teamId) {
    const result = await db.query(
      `SELECT
         (SELECT COUNT(*) FROM knowledge_items WHERE team_id = $1) as knowledge_items,
         (SELECT COUNT(*) FROM decisions WHERE team_id = $1) as decisions,
         (SELECT COUNT(*) FROM briefings WHERE team_id = $1) as briefings,
         (SELECT COUNT(*) FROM indexed_messages WHERE team_id = $1) as indexed_messages,
         (SELECT COUNT(DISTINCT user_id) FROM analytics_events WHERE team_id = $1 AND created_at > NOW() - INTERVAL '7 days') as active_users_7d,
         (SELECT COUNT(*) FROM analytics_events WHERE team_id = $1 AND feature = 'ask') as total_searches,
         (SELECT COUNT(*) FROM analytics_events WHERE team_id = $1 AND feature = 'ask' AND metadata->>'found_answer' = 'true') as successful_searches`,
      [teamId]
    );
    return result.rows[0];
  },
};

// Indexing state operations
const indexingState = {
  async upsert(teamId, channelId, data) {
    const result = await db.query(
      `INSERT INTO indexing_state (team_id, channel_id, last_indexed_ts, message_count, status)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (team_id, channel_id) DO UPDATE SET
         last_indexed_ts = $3, message_count = $4, status = $5, updated_at = NOW()
       RETURNING *`,
      [teamId, channelId, data.last_indexed_ts, data.message_count, data.status]
    );
    return result.rows[0];
  },

  async get(teamId, channelId) {
    const result = await db.query(
      'SELECT * FROM indexing_state WHERE team_id = $1 AND channel_id = $2',
      [teamId, channelId]
    );
    return result.rows[0];
  },
};

module.exports = {
  workspaces,
  messages,
  knowledge,
  decisions,
  briefings,
  digests,
  analytics,
  indexingState,
};

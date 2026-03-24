-- SlackBrain Database Schema
-- Migration 001: Initial Setup

-- Workspaces table (installed teams)
CREATE TABLE IF NOT EXISTS workspaces (
    team_id VARCHAR(32) PRIMARY KEY,
    team_name VARCHAR(255) NOT NULL,
    bot_token TEXT NOT NULL,
    bot_user_id VARCHAR(32),
    installed_by VARCHAR(32) NOT NULL,
    tier VARCHAR(20) NOT NULL DEFAULT 'free',
    settings JSONB NOT NULL DEFAULT '{}',
    installed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Workspace users with roles
CREATE TABLE IF NOT EXISTS workspace_users (
    id SERIAL PRIMARY KEY,
    team_id VARCHAR(32) NOT NULL REFERENCES workspaces(team_id) ON DELETE CASCADE,
    user_id VARCHAR(32) NOT NULL,
    user_name VARCHAR(255),
    display_name VARCHAR(255),
    role VARCHAR(20) NOT NULL DEFAULT 'member',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(team_id, user_id)
);

-- Indexed messages (metadata, not full content - that's in Pinecone)
CREATE TABLE IF NOT EXISTS indexed_messages (
    id SERIAL PRIMARY KEY,
    team_id VARCHAR(32) NOT NULL REFERENCES workspaces(team_id) ON DELETE CASCADE,
    channel_id VARCHAR(32) NOT NULL,
    channel_name VARCHAR(255),
    message_ts VARCHAR(32) NOT NULL,
    thread_ts VARCHAR(32),
    user_id VARCHAR(32) NOT NULL,
    user_name VARCHAR(255),
    text TEXT,
    permalink TEXT,
    has_links BOOLEAN DEFAULT FALSE,
    has_code BOOLEAN DEFAULT FALSE,
    reaction_count INTEGER DEFAULT 0,
    reply_count INTEGER DEFAULT 0,
    indexed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(team_id, channel_id, message_ts)
);

CREATE INDEX idx_messages_team_channel ON indexed_messages(team_id, channel_id);
CREATE INDEX idx_messages_team_user ON indexed_messages(team_id, user_id);
CREATE INDEX idx_messages_created ON indexed_messages(created_at);

-- Knowledge base (captured via /tribal emoji reactions)
CREATE TABLE IF NOT EXISTS knowledge_items (
    id SERIAL PRIMARY KEY,
    team_id VARCHAR(32) NOT NULL REFERENCES workspaces(team_id) ON DELETE CASCADE,
    message_ts VARCHAR(32) NOT NULL,
    channel_id VARCHAR(32) NOT NULL,
    channel_name VARCHAR(255),
    author_user_id VARCHAR(32) NOT NULL,
    author_user_name VARCHAR(255),
    captured_by_user_id VARCHAR(32) NOT NULL,
    captured_by_user_name VARCHAR(255),
    original_text TEXT NOT NULL,
    thread_context TEXT,
    title VARCHAR(500) NOT NULL,
    summary TEXT NOT NULL,
    category VARCHAR(100) NOT NULL DEFAULT 'General',
    knowledge_type VARCHAR(50) NOT NULL DEFAULT 'Reference',
    tags TEXT[] DEFAULT '{}',
    key_takeaway TEXT,
    permalink TEXT,
    vector_id VARCHAR(255),
    view_count INTEGER DEFAULT 0,
    helpful_count INTEGER DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_knowledge_team ON knowledge_items(team_id);
CREATE INDEX idx_knowledge_category ON knowledge_items(team_id, category);
CREATE INDEX idx_knowledge_tags ON knowledge_items USING GIN(tags);

-- Decisions log
CREATE TABLE IF NOT EXISTS decisions (
    id SERIAL PRIMARY KEY,
    team_id VARCHAR(32) NOT NULL REFERENCES workspaces(team_id) ON DELETE CASCADE,
    title VARCHAR(500) NOT NULL,
    description TEXT NOT NULL,
    alternatives TEXT,
    reasoning TEXT,
    involved_users TEXT[] DEFAULT '{}',
    category VARCHAR(100) NOT NULL DEFAULT 'General',
    impact_level VARCHAR(20) NOT NULL DEFAULT 'medium',
    channel_id VARCHAR(32),
    channel_name VARCHAR(255),
    message_ts VARCHAR(32),
    logged_by_user_id VARCHAR(32) NOT NULL,
    logged_by_user_name VARCHAR(255),
    vector_id VARCHAR(255),
    status VARCHAR(20) NOT NULL DEFAULT 'active',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_decisions_team ON decisions(team_id);
CREATE INDEX idx_decisions_category ON decisions(team_id, category);
CREATE INDEX idx_decisions_created ON decisions(created_at);

-- Briefings
CREATE TABLE IF NOT EXISTS briefings (
    id SERIAL PRIMARY KEY,
    team_id VARCHAR(32) NOT NULL REFERENCES workspaces(team_id) ON DELETE CASCADE,
    target_user_id VARCHAR(32) NOT NULL,
    target_user_name VARCHAR(255),
    channel_id VARCHAR(32) NOT NULL,
    channel_name VARCHAR(255),
    briefing_text TEXT NOT NULL,
    generated_by_user_id VARCHAR(32) NOT NULL,
    message_count_analyzed INTEGER DEFAULT 0,
    time_range_start TIMESTAMPTZ,
    time_range_end TIMESTAMPTZ,
    is_update BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_briefings_team_user ON briefings(team_id, target_user_id);

-- Digest preferences
CREATE TABLE IF NOT EXISTS digest_preferences (
    id SERIAL PRIMARY KEY,
    team_id VARCHAR(32) NOT NULL REFERENCES workspaces(team_id) ON DELETE CASCADE,
    user_id VARCHAR(32) NOT NULL,
    enabled BOOLEAN NOT NULL DEFAULT TRUE,
    delivery_hour INTEGER NOT NULL DEFAULT 9,
    timezone VARCHAR(50) NOT NULL DEFAULT 'America/New_York',
    channels TEXT[] DEFAULT '{}',
    last_delivered_at TIMESTAMPTZ,
    click_history JSONB DEFAULT '[]',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(team_id, user_id)
);

-- Digest history
CREATE TABLE IF NOT EXISTS digest_history (
    id SERIAL PRIMARY KEY,
    team_id VARCHAR(32) NOT NULL REFERENCES workspaces(team_id) ON DELETE CASCADE,
    user_id VARCHAR(32) NOT NULL,
    digest_text TEXT NOT NULL,
    items_included INTEGER DEFAULT 0,
    delivered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    opened_at TIMESTAMPTZ,
    clicks JSONB DEFAULT '[]'
);

CREATE INDEX idx_digest_history_user ON digest_history(team_id, user_id);

-- Analytics / metrics
CREATE TABLE IF NOT EXISTS analytics_events (
    id SERIAL PRIMARY KEY,
    team_id VARCHAR(32) NOT NULL,
    user_id VARCHAR(32),
    event_type VARCHAR(50) NOT NULL,
    feature VARCHAR(30) NOT NULL,
    metadata JSONB DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_analytics_team ON analytics_events(team_id, feature);
CREATE INDEX idx_analytics_created ON analytics_events(created_at);

-- Indexing state tracking
CREATE TABLE IF NOT EXISTS indexing_state (
    id SERIAL PRIMARY KEY,
    team_id VARCHAR(32) NOT NULL REFERENCES workspaces(team_id) ON DELETE CASCADE,
    channel_id VARCHAR(32) NOT NULL,
    last_indexed_ts VARCHAR(32),
    message_count INTEGER DEFAULT 0,
    status VARCHAR(20) NOT NULL DEFAULT 'pending',
    error_message TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE(team_id, channel_id)
);

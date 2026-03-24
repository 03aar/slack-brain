require('dotenv').config();

const config = {
  slack: {
    clientId: process.env.SLACK_CLIENT_ID,
    clientSecret: process.env.SLACK_CLIENT_SECRET,
    signingSecret: process.env.SLACK_SIGNING_SECRET,
    stateSecret: process.env.SLACK_STATE_SECRET || 'slackbrain-state-secret',
    appToken: process.env.SLACK_APP_TOKEN,
  },
  database: {
    url: process.env.DATABASE_URL || 'postgresql://localhost:5432/slackbrain',
  },
  redis: {
    url: process.env.REDIS_URL || 'redis://localhost:6379',
  },
  pinecone: {
    apiKey: process.env.PINECONE_API_KEY,
    indexName: process.env.PINECONE_INDEX_NAME || 'slackbrain',
  },
  anthropic: {
    apiKey: process.env.ANTHROPIC_API_KEY,
  },
  app: {
    port: parseInt(process.env.PORT, 10) || 3000,
    env: process.env.NODE_ENV || 'development',
    url: process.env.APP_URL || 'http://localhost:3000',
    logLevel: process.env.LOG_LEVEL || 'info',
  },
  features: {
    tribalEmoji: process.env.TRIBAL_EMOJI || 'books',
    defaultDigestHour: parseInt(process.env.DEFAULT_DIGEST_HOUR, 10) || 9,
    defaultDigestTimezone: process.env.DEFAULT_DIGEST_TIMEZONE || 'America/New_York',
    qaChannelName: process.env.QA_CHANNEL_NAME || 'questions',
    decisionLogChannelName: process.env.DECISION_LOG_CHANNEL_NAME || 'decision-log',
  },
  rateLimit: {
    maxRequestsPerMinute: parseInt(process.env.RATE_LIMIT_RPM, 10) || 30,
    maxRequestsPerHour: parseInt(process.env.RATE_LIMIT_RPH, 10) || 300,
  },
  tiers: {
    free: { searchDays: 30, maxUsers: 20 },
    team: { searchDays: null, pricePerUser: 6 },
    enterprise: { searchDays: null, pricePerUser: 12, privateChannels: true, compliance: true, sso: true },
  },
};

module.exports = config;

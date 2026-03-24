#!/usr/bin/env node

/**
 * Initial setup script for SlackBrain.
 * Validates configuration and creates necessary resources.
 */

require('dotenv').config();

const config = require('../src/config');

async function setup() {
  console.log('SlackBrain Setup\n');

  // Check required environment variables
  const required = [
    ['SLACK_CLIENT_ID', config.slack.clientId],
    ['SLACK_CLIENT_SECRET', config.slack.clientSecret],
    ['SLACK_SIGNING_SECRET', config.slack.signingSecret],
    ['DATABASE_URL', config.database.url],
    ['REDIS_URL', config.redis.url],
    ['PINECONE_API_KEY', config.pinecone.apiKey],
    ['ANTHROPIC_API_KEY', config.anthropic.apiKey],
  ];

  let allSet = true;
  for (const [name, value] of required) {
    const status = value ? 'OK' : 'MISSING';
    const icon = value ? 'v' : 'x';
    console.log(`  [${icon}] ${name}: ${status}`);
    if (!value) allSet = false;
  }

  console.log('');

  if (!allSet) {
    console.error('Some required environment variables are missing.');
    console.error('Copy .env.example to .env and fill in the values.');
    process.exit(1);
  }

  // Test database connection
  console.log('Testing database connection...');
  try {
    const { pool } = require('../src/config/database');
    const result = await pool.query('SELECT NOW()');
    console.log(`  Database OK (${result.rows[0].now})`);
    await pool.end();
  } catch (err) {
    console.error(`  Database connection failed: ${err.message}`);
    console.error('  Make sure PostgreSQL is running and DATABASE_URL is correct.');
    process.exit(1);
  }

  // Test Redis connection
  console.log('Testing Redis connection...');
  try {
    const Redis = require('ioredis');
    const redis = new Redis(config.redis.url);
    await redis.ping();
    console.log('  Redis OK');
    redis.disconnect();
  } catch (err) {
    console.error(`  Redis connection failed: ${err.message}`);
    console.error('  Make sure Redis is running and REDIS_URL is correct.');
    process.exit(1);
  }

  // Test Pinecone connection
  console.log('Testing Pinecone connection...');
  try {
    const { Pinecone } = require('@pinecone-database/pinecone');
    const pc = new Pinecone({ apiKey: config.pinecone.apiKey });
    const indexes = await pc.listIndexes();
    const indexExists = indexes.indexes?.some((i) => i.name === config.pinecone.indexName);
    if (indexExists) {
      console.log(`  Pinecone OK (index "${config.pinecone.indexName}" found)`);
    } else {
      console.log(`  Pinecone connected but index "${config.pinecone.indexName}" not found.`);
      console.log('  Create it in the Pinecone dashboard with dimension 1024 (for multilingual-e5-large).');
    }
  } catch (err) {
    console.error(`  Pinecone connection failed: ${err.message}`);
    process.exit(1);
  }

  // Test Anthropic API
  console.log('Testing Anthropic API...');
  try {
    const Anthropic = require('@anthropic-ai/sdk');
    const client = new Anthropic({ apiKey: config.anthropic.apiKey });
    const response = await client.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 10,
      messages: [{ role: 'user', content: 'Say "ok"' }],
    });
    console.log('  Anthropic API OK');
  } catch (err) {
    console.error(`  Anthropic API failed: ${err.message}`);
    process.exit(1);
  }

  console.log('\nSetup complete! Run `npm run migrate` to set up the database, then `npm start` to launch.');
}

setup().catch((err) => {
  console.error('Setup failed:', err);
  process.exit(1);
});

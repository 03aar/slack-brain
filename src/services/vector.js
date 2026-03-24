const { Pinecone } = require('@pinecone-database/pinecone');
const config = require('../config');
const logger = require('./logger');

let pineconeIndex = null;

async function getIndex() {
  if (pineconeIndex) return pineconeIndex;

  const pc = new Pinecone({ apiKey: config.pinecone.apiKey });
  pineconeIndex = pc.index(config.pinecone.indexName);
  return pineconeIndex;
}

/**
 * Generate a simple hash-based vector from text.
 * In production, replace with a proper embedding model (e.g., OpenAI ada-002 or Cohere).
 * For now we use Pinecone's built-in inference.
 */
async function generateEmbedding(text) {
  const pc = new Pinecone({ apiKey: config.pinecone.apiKey });

  const response = await pc.inference.embed('multilingual-e5-large', [text], {
    inputType: 'passage',
  });

  return response.data[0].values;
}

async function generateQueryEmbedding(text) {
  const pc = new Pinecone({ apiKey: config.pinecone.apiKey });

  const response = await pc.inference.embed('multilingual-e5-large', [text], {
    inputType: 'query',
  });

  return response.data[0].values;
}

/**
 * Upsert message vectors into Pinecone
 */
async function upsertMessages(teamId, vectors) {
  const index = await getIndex();
  const namespace = index.namespace(teamId);

  // Pinecone allows batches of 100
  const batchSize = 100;
  for (let i = 0; i < vectors.length; i += batchSize) {
    const batch = vectors.slice(i, i + batchSize);
    await namespace.upsert(batch);
  }

  logger.info(`Upserted ${vectors.length} vectors for team ${teamId}`);
}

/**
 * Query for similar messages
 */
async function querySimilar(teamId, queryText, options = {}) {
  const {
    topK = 10,
    filter = {},
    includeMetadata = true,
  } = options;

  const index = await getIndex();
  const namespace = index.namespace(teamId);
  const queryVector = await generateQueryEmbedding(queryText);

  const results = await namespace.query({
    vector: queryVector,
    topK,
    filter,
    includeMetadata,
  });

  return results.matches || [];
}

/**
 * Delete vectors for a team (used on uninstall)
 */
async function deleteTeamVectors(teamId) {
  const index = await getIndex();
  const namespace = index.namespace(teamId);
  await namespace.deleteAll();
  logger.info(`Deleted all vectors for team ${teamId}`);
}

/**
 * Query experts by topic - finds messages related to a topic and groups by user
 */
async function queryExpertMessages(teamId, topic, options = {}) {
  const { topK = 50 } = options;

  const matches = await querySimilar(teamId, topic, { topK });

  // Group by user
  const userMap = new Map();
  for (const match of matches) {
    const userId = match.metadata?.user_id;
    if (!userId) continue;

    if (!userMap.has(userId)) {
      userMap.set(userId, {
        user_id: userId,
        user_name: match.metadata.user_name,
        messages: [],
        total_score: 0,
      });
    }

    const entry = userMap.get(userId);
    entry.messages.push({
      text: match.metadata.text,
      score: match.score,
      channel: match.metadata.channel_name,
      timestamp: match.metadata.timestamp,
    });
    entry.total_score += match.score;
  }

  return Array.from(userMap.values())
    .sort((a, b) => b.total_score - a.total_score)
    .slice(0, 10);
}

module.exports = {
  generateEmbedding,
  generateQueryEmbedding,
  upsertMessages,
  querySimilar,
  deleteTeamVectors,
  queryExpertMessages,
};

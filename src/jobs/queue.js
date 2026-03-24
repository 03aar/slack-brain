const Bull = require('bull');
const config = require('../config');
const logger = require('../services/logger');

// Create queues
const indexQueue = new Bull('indexing', config.redis.url, {
  defaultJobOptions: {
    removeOnComplete: 100,
    removeOnFail: 50,
    attempts: 3,
    backoff: { type: 'exponential', delay: 5000 },
  },
});

const briefingQueue = new Bull('briefings', config.redis.url, {
  defaultJobOptions: {
    removeOnComplete: 50,
    removeOnFail: 20,
    attempts: 2,
    backoff: { type: 'exponential', delay: 10000 },
  },
});

const digestQueue = new Bull('digests', config.redis.url, {
  defaultJobOptions: {
    removeOnComplete: 100,
    removeOnFail: 50,
    attempts: 2,
    backoff: { type: 'exponential', delay: 10000 },
  },
});

// Queue name mapping
const queues = {
  indexMessages: indexQueue,
  generateBriefing: briefingQueue,
  generateDigest: digestQueue,
};

async function addJob(name, data, options = {}) {
  const queue = queues[name];
  if (!queue) {
    throw new Error(`Unknown job queue: ${name}`);
  }
  const job = await queue.add(name, data, options);
  logger.info(`Job added: ${name}`, { jobId: job.id });
  return job;
}

function setupWorkers() {
  // Index messages worker
  indexQueue.process('indexMessages', async (job) => {
    const { processIndexing } = require('./indexMessages');
    return processIndexing(job.data);
  });

  // Briefing generation worker
  briefingQueue.process('generateBriefing', async (job) => {
    const { processBriefing } = require('../features/context/handlers');
    return processBriefing(job.data);
  });

  // Digest generation worker
  digestQueue.process('generateDigest', async (job) => {
    const { processDigest } = require('../features/digest/handlers');
    return processDigest(job.data);
  });

  // Error handling for all queues
  [indexQueue, briefingQueue, digestQueue].forEach((queue) => {
    queue.on('failed', (job, err) => {
      logger.error(`Job failed: ${job.name}`, {
        jobId: job.id,
        error: err.message,
        attempts: job.attemptsMade,
      });
    });

    queue.on('completed', (job) => {
      logger.info(`Job completed: ${job.name}`, { jobId: job.id });
    });
  });

  logger.info('Job workers initialized');
}

async function closeQueues() {
  await Promise.all([
    indexQueue.close(),
    briefingQueue.close(),
    digestQueue.close(),
  ]);
}

module.exports = { addJob, setupWorkers, closeQueues, indexQueue, briefingQueue, digestQueue };

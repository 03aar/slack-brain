const { CronJob } = require('cron');
const models = require('../../models');
const { addJob } = require('../../jobs/queue');
const logger = require('../../services/logger');

function startDigestScheduler() {
  // Run every hour to check if any digests need to be sent
  const job = new CronJob('0 * * * *', async () => {
    const currentHour = new Date().getUTCHours();
    logger.info('Checking for scheduled digests', { hour: currentHour });

    try {
      // Get all active digests for this hour
      // Note: This is simplified - in production, handle timezone conversion properly
      const activeDigests = await models.digests.getActiveDigests(currentHour);

      for (const digest of activeDigests) {
        await addJob('generateDigest', {
          teamId: digest.team_id,
          userId: digest.user_id,
          onDemand: false,
        });
      }

      if (activeDigests.length > 0) {
        logger.info(`Queued ${activeDigests.length} digests for delivery`);
      }
    } catch (err) {
      logger.error('Error in digest scheduler', { error: err.message });
    }
  });

  job.start();
  logger.info('Digest scheduler started');
  return job;
}

module.exports = { startDigestScheduler };

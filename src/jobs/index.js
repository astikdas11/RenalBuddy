const cron = require('node-cron');
const env = require('../config/env');
const logger = require('../config/logger');
const { runSubscriptionExpiryJob } = require('./subscriptionExpiry.job');
const { runGracePeriodExpiryJob } = require('./gracePeriodExpiry.job');
const { runPendingAuthExpiryJob } = require('./pendingAuthExpiry.job');
const { runRazorpaySyncJob } = require('./razorpaySync.job');
const { runAuthCleanupJob } = require('./authCleanup.job');

const scheduledTasks = [];

function startCronJobs() {
  if (!env.CRON_ENABLED) {
    logger.info({ module: 'cron' }, 'Cron jobs disabled via CRON_ENABLED=false');
    return;
  }

  scheduledTasks.push(
    cron.schedule('*/5 * * * *', runSubscriptionExpiryJob, { timezone: 'UTC' }),
    cron.schedule('*/10 * * * *', runGracePeriodExpiryJob, { timezone: 'UTC' }),
    cron.schedule('0 * * * *', runPendingAuthExpiryJob, { timezone: 'UTC' }),
    cron.schedule('*/30 * * * *', runRazorpaySyncJob, { timezone: 'UTC' }),
    cron.schedule('0 2 * * *', runAuthCleanupJob, { timezone: 'UTC' })
  );

  logger.info({ module: 'cron', count: scheduledTasks.length }, 'Background cron jobs scheduled');
}

function stopCronJobs() {
  for (const task of scheduledTasks) {
    task.stop();
  }
  scheduledTasks.length = 0;
  logger.info({ module: 'cron' }, 'Background cron jobs stopped');
}

module.exports = { startCronJobs, stopCronJobs };

const { prisma } = require('../config/database');
const logger = require('../config/logger');
const lifecycleService = require('../modules/subscriptions/subscription.lifecycle.service');
const { withAdvisoryLock } = require('./advisoryLock.util');

const LOCK_ID = 901002;

async function runGracePeriodExpiryJob() {
  await withAdvisoryLock(LOCK_ID, 'gracePeriodExpiryJob', async () => {
    const now = new Date();
    const graceExpired = await prisma.subscription.findMany({
      where: {
        status: 'GRACE_PERIOD',
        gracePeriodEndsAt: { lte: now },
      },
      select: { userId: true },
      distinct: ['userId'],
      take: 50,
    });

    for (const { userId } of graceExpired) {
      await lifecycleService.reconcileUserSubscription(userId);
    }

    if (graceExpired.length > 0) {
      logger.info({ module: 'cron', job: 'gracePeriodExpiryJob', count: graceExpired.length }, 'Processed grace-expired subscriptions');
    }
  });
}

module.exports = { runGracePeriodExpiryJob };

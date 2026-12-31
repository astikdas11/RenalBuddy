const { prisma } = require('../config/database');
const logger = require('../config/logger');
const lifecycleService = require('../modules/subscriptions/subscription.lifecycle.service');
const { withAdvisoryLock } = require('./advisoryLock.util');

const LOCK_ID = 901001;

async function runSubscriptionExpiryJob() {
  await withAdvisoryLock(LOCK_ID, 'subscriptionExpiryJob', async () => {
    const now = new Date();
    const expiredSubs = await prisma.subscription.findMany({
      where: {
        status: 'ACTIVE',
        currentPeriodEnd: { lte: now },
      },
      select: { userId: true },
      distinct: ['userId'],
      take: 50,
    });

    for (const { userId } of expiredSubs) {
      await lifecycleService.reconcileUserSubscription(userId);
    }

    if (expiredSubs.length > 0) {
      logger.info({ module: 'cron', job: 'subscriptionExpiryJob', count: expiredSubs.length }, 'Processed expired subscriptions');
    }
  });
}

module.exports = { runSubscriptionExpiryJob };

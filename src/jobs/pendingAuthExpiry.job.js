const env = require('../config/env');
const { prisma } = require('../config/database');
const logger = require('../config/logger');
const { withAdvisoryLock } = require('./advisoryLock.util');

const LOCK_ID = 901003;

async function runPendingAuthExpiryJob() {
  await withAdvisoryLock(LOCK_ID, 'pendingAuthExpiryJob', async () => {
    const cutoff = new Date(Date.now() - env.PENDING_AUTH_EXPIRY_HOURS * 60 * 60 * 1000);
    const result = await prisma.subscription.updateMany({
      where: {
        status: 'PENDING_AUTH',
        createdAt: { lte: cutoff },
      },
      data: {
        status: 'EXPIRED',
        endedAt: new Date(),
      },
    });

    if (result.count > 0) {
      logger.info({ module: 'cron', job: 'pendingAuthExpiryJob', count: result.count }, 'Expired stale PENDING_AUTH subscriptions');
    }
  });
}

module.exports = { runPendingAuthExpiryJob };

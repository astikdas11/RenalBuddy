const { prisma } = require('../config/database');
const logger = require('../config/logger');
const { withAdvisoryLock } = require('./advisoryLock.util');

const LOCK_ID = 901005;

async function runAuthCleanupJob() {
  await withAdvisoryLock(LOCK_ID, 'authCleanupJob', async () => {
    const now = new Date();
    const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

    const [otps, tokens, idemp] = await Promise.all([
      prisma.otpVerification.deleteMany({
        where: { expiresAt: { lt: sevenDaysAgo } },
      }),
      prisma.refreshToken.deleteMany({
        where: {
          OR: [
            { expiresAt: { lt: thirtyDaysAgo } },
            { revokedAt: { lt: thirtyDaysAgo } },
          ],
        },
      }),
      prisma.idempotencyKey.deleteMany({
        where: { expiresAt: { lt: now } },
      }),
    ]);

    logger.info(
      { module: 'cron', job: 'authCleanupJob', otps: otps.count, tokens: tokens.count, idempotencyKeys: idemp.count },
      'Auth & idempotency cleanup completed'
    );
  });
}

module.exports = { runAuthCleanupJob };

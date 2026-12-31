const { prisma } = require('../config/database');
const logger = require('../config/logger');
const razorpayAdapter = require('../integrations/razorpay/razorpay.adapter');
const { withAdvisoryLock } = require('./advisoryLock.util');

const LOCK_ID = 901004;

async function runRazorpaySyncJob() {
  await withAdvisoryLock(LOCK_ID, 'razorpaySyncJob', async () => {
    const now = new Date();
    const twoHoursAgo = new Date(now.getTime() - 2 * 60 * 60 * 1000);
    const twoHoursAhead = new Date(now.getTime() + 2 * 60 * 60 * 1000);

    const candidates = await prisma.subscription.findMany({
      where: {
        status: { in: ['ACTIVE', 'GRACE_PERIOD'] },
        autoRenew: true,
        razorpaySubscriptionId: { not: null },
        currentPeriodEnd: { gte: twoHoursAgo, lte: twoHoursAhead },
      },
      take: 25,
    });

    for (const sub of candidates) {
      try {
        const rzpSub = await razorpayAdapter.fetchSubscription(sub.razorpaySubscriptionId);
        if (rzpSub?.current_end) {
          const rzpEnd = new Date(rzpSub.current_end * 1000);
          if (sub.currentPeriodEnd && rzpEnd > sub.currentPeriodEnd && rzpSub.status === 'active') {
            await prisma.subscription.update({
              where: { id: sub.id },
              data: {
                status: 'ACTIVE',
                razorpayStatus: rzpSub.status,
                currentPeriodStart: rzpSub.current_start ? new Date(rzpSub.current_start * 1000) : sub.currentPeriodStart,
                currentPeriodEnd: rzpEnd,
                paidCount: rzpSub.paid_count || sub.paidCount,
                gracePeriodStartedAt: null,
                gracePeriodEndsAt: null,
                failedRenewalCount: 0,
              },
            });
          }
        }
      } catch (err) {
        logger.warn({ module: 'cron', job: 'razorpaySyncJob', subId: sub.id, errMessage: err.message }, 'Sync check failed');
      }
    }
  });
}

module.exports = { runRazorpaySyncJob };

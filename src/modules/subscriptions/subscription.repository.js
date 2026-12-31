const { prisma } = require('../../config/database');

/**
 * Acquires PostgreSQL row-level locks on all subscription rows for a user
 * inside an active Prisma $transaction to serialize concurrent state transitions.
 * @param {any} tx
 * @param {string} userId
 */
async function lockUserSubscriptions(tx, userId) {
  await tx.$queryRaw`SELECT id FROM subscriptions WHERE user_id = ${userId}::uuid FOR UPDATE`;
  return tx.subscription.findMany({
    where: { userId },
    include: { plan: true, scheduledPlan: true },
    orderBy: { createdAt: 'desc' },
  });
}

async function getUserSubscriptions(userId) {
  return prisma.subscription.findMany({
    where: { userId },
    include: { plan: true, scheduledPlan: true },
    orderBy: { createdAt: 'desc' },
  });
}

async function getSubscriptionHistory(userId, { page = 1, limit = 20 }) {
  const skip = (page - 1) * limit;
  const [items, total] = await Promise.all([
    prisma.subscriptionHistory.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
    }),
    prisma.subscriptionHistory.count({ where: { userId } }),
  ]);

  return {
    items,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit) || 1,
    },
  };
}

module.exports = {
  lockUserSubscriptions,
  getUserSubscriptions,
  getSubscriptionHistory,
};

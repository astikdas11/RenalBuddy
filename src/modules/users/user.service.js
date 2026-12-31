const { prisma } = require('../../config/database');
const { NotFoundError } = require('../../utils/errors');
const lifecycleService = require('../subscriptions/subscription.lifecycle.service');

async function getMyProfile(userId) {
  await lifecycleService.reconcileUserSubscription(userId);

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      isEmailVerified: true,
      createdAt: true,
      subscriptions: {
        where: { status: { in: ['ACTIVE', 'GRACE_PERIOD'] } },
        include: { plan: true },
        orderBy: { createdAt: 'desc' },
        take: 1,
      },
    },
  });

  if (!user) {
    throw new NotFoundError('User not found.', 'USER_NOT_FOUND');
  }

  const activeSub = user.subscriptions[0] || null;

  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    isEmailVerified: user.isEmailVerified,
    createdAt: user.createdAt,
    activePlan: activeSub
      ? {
          code: activeSub.plan.code,
          sku: activeSub.plan.sku,
          status: activeSub.status,
          currentPeriodEnd: activeSub.currentPeriodEnd,
        }
      : null,
  };
}

module.exports = { getMyProfile };

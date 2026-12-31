const { prisma } = require('../../config/database');

async function getUserPayments(userId, { page = 1, limit = 20, status }) {
  const skip = (page - 1) * limit;
  const where = {
    userId,
    ...(status ? { status } : {}),
  };

  const [items, total] = await Promise.all([
    prisma.payment.findMany({
      where,
      include: {
        subscription: { include: { plan: true } },
        transactions: true,
      },
      orderBy: { createdAt: 'desc' },
      skip,
      take: limit,
    }),
    prisma.payment.count({ where }),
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

async function getUserPaymentById(userId, paymentId) {
  return prisma.payment.findFirst({
    where: { id: paymentId, userId },
    include: {
      subscription: { include: { plan: true } },
      transactions: true,
    },
  });
}

module.exports = { getUserPayments, getUserPaymentById };

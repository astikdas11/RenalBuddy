const { prisma } = require('../../config/database');
const { NotFoundError } = require('../../utils/errors');

function formatPlan(plan) {
  return {
    id: plan.id,
    code: plan.code,
    sku: plan.sku,
    name: plan.name,
    description: plan.description,
    billingCycle: plan.billingCycle,
    amountPaise: plan.amountPaise,
    displayPriceInr: (plan.amountPaise / 100).toFixed(2),
    currency: plan.currency,
    tierLevel: plan.tierLevel,
    durationDays: plan.durationDays,
    entitlements: plan.entitlements,
    entitlementSchemaVersion: plan.entitlementSchemaVersion,
  };
}

async function listPlans({ billingCycle, includeFree }) {
  const where = {
    isActive: true,
    ...(billingCycle ? { billingCycle } : {}),
    ...(!includeFree ? { code: { not: 'FREE' } } : {}),
  };

  const plans = await prisma.plan.findMany({
    where,
    orderBy: [{ tierLevel: 'asc' }, { amountPaise: 'asc' }],
  });

  return plans.map(formatPlan);
}

async function getPlanById(planId) {
  const plan = await prisma.plan.findFirst({
    where: { id: planId, isActive: true },
  });

  if (!plan) {
    throw new NotFoundError('Plan not found.', 'PLAN_NOT_FOUND');
  }

  return formatPlan(plan);
}

module.exports = { listPlans, getPlanById, formatPlan };

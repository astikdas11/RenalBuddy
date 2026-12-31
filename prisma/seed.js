const { PrismaClient } = require('@prisma/client');
require('dotenv').config();

const prisma = new PrismaClient();

const PLANS = [
  {
    code: 'FREE',
    sku: 'FREE_LIFETIME',
    name: 'Free Plan',
    description: 'Default lifetime free plan assigned upon email verification.',
    billingCycle: 'LIFETIME',
    amountPaise: 0,
    currency: 'INR',
    tierLevel: 0,
    durationDays: null,
    razorpayPlanId: null,
    entitlements: {},
    entitlementSchemaVersion: 1,
    isActive: true,
  },
  {
    code: 'PRO',
    sku: 'PRO_MONTHLY',
    name: 'Pro Plan (Monthly)',
    description: 'Monthly recurring Pro subscription.',
    billingCycle: 'MONTHLY',
    amountPaise: 19900,
    currency: 'INR',
    tierLevel: 1,
    durationDays: 30,
    razorpayPlanId: process.env.RZP_PLAN_PRO_MONTHLY || 'plan_test_pro_monthly',
    entitlements: {},
    entitlementSchemaVersion: 1,
    isActive: true,
  },
  {
    code: 'PRO',
    sku: 'PRO_YEARLY',
    name: 'Pro Plan (Yearly)',
    description: 'Yearly recurring Pro subscription.',
    billingCycle: 'YEARLY',
    amountPaise: 199900,
    currency: 'INR',
    tierLevel: 1,
    durationDays: 365,
    razorpayPlanId: process.env.RZP_PLAN_PRO_YEARLY || 'plan_test_pro_yearly',
    entitlements: {},
    entitlementSchemaVersion: 1,
    isActive: true,
  },
  {
    code: 'PRO_PLUS',
    sku: 'PRO_PLUS_MONTHLY',
    name: 'Pro Plus Plan (Monthly)',
    description: 'Monthly recurring Pro Plus subscription.',
    billingCycle: 'MONTHLY',
    amountPaise: 39900,
    currency: 'INR',
    tierLevel: 2,
    durationDays: 30,
    razorpayPlanId: process.env.RZP_PLAN_PRO_PLUS_MONTHLY || 'plan_test_pro_plus_monthly',
    entitlements: {},
    entitlementSchemaVersion: 1,
    isActive: true,
  },
  {
    code: 'PRO_PLUS',
    sku: 'PRO_PLUS_YEARLY',
    name: 'Pro Plus Plan (Yearly)',
    description: 'Yearly recurring Pro Plus subscription.',
    billingCycle: 'YEARLY',
    amountPaise: 399900,
    currency: 'INR',
    tierLevel: 2,
    durationDays: 365,
    razorpayPlanId: process.env.RZP_PLAN_PRO_PLUS_YEARLY || 'plan_test_pro_plus_yearly',
    entitlements: {},
    entitlementSchemaVersion: 1,
    isActive: true,
  },
];

async function main() {
  for (const plan of PLANS) {
    await prisma.plan.upsert({
      where: { sku: plan.sku },
      update: {
        name: plan.name,
        description: plan.description,
        amountPaise: plan.amountPaise,
        tierLevel: plan.tierLevel,
        durationDays: plan.durationDays,
        razorpayPlanId: plan.razorpayPlanId,
        isActive: plan.isActive,
      },
      create: plan,
    });
  }
  console.log(`Seeded ${PLANS.length} subscription plans.`);
}

main()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

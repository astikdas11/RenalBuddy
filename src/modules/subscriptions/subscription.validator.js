const { z } = require('zod');

const upgradeSubscriptionSchema = {
  body: z.object({
    targetPlanId: z.string().uuid('Invalid targetPlanId UUID'),
    upgradeMode: z.enum(['SINGLE_CYCLE', 'RECURRING']).optional().default('SINGLE_CYCLE'),
  }).strict(),
};

const downgradeSubscriptionSchema = {
  body: z.object({
    targetPlanId: z.string().uuid('Invalid targetPlanId UUID'),
  }).strict(),
};

const historyQuerySchema = {
  query: z.object({
    page: z.coerce.number().int().positive().optional().default(1),
    limit: z.coerce.number().int().min(1).max(100).optional().default(20),
  }),
};

module.exports = {
  upgradeSubscriptionSchema,
  downgradeSubscriptionSchema,
  historyQuerySchema,
};

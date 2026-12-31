const { z } = require('zod');

const listPlansSchema = {
  query: z.object({
    billingCycle: z.enum(['LIFETIME', 'MONTHLY', 'YEARLY']).optional(),
    includeFree: z
      .enum(['true', 'false'])
      .optional()
      .default('true')
      .transform((v) => v === 'true'),
  }),
};

const getPlanSchema = {
  params: z.object({
    planId: z.string().uuid('Invalid planId UUID'),
  }),
};

module.exports = { listPlansSchema, getPlanSchema };

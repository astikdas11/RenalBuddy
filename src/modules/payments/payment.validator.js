const { z } = require('zod');

const createSubscriptionSchema = {
  body: z.object({
    planId: z.string().uuid('Invalid planId UUID'),
  }).strict(),
};

const verifyPaymentSchema = {
  body: z.object({
    razorpay_payment_id: z.string().min(1, 'razorpay_payment_id is required'),
    razorpay_subscription_id: z.string().min(1, 'razorpay_subscription_id is required'),
    razorpay_signature: z.string().min(1, 'razorpay_signature is required'),
  }).strict(),
};

const paymentHistorySchema = {
  query: z.object({
    page: z.coerce.number().int().positive().optional().default(1),
    limit: z.coerce.number().int().min(1).max(100).optional().default(20),
    status: z.enum(['INITIATED', 'AUTHORIZED', 'CAPTURED', 'FAILED', 'REFUNDED']).optional(),
  }),
};

const getPaymentSchema = {
  params: z.object({
    paymentId: z.string().uuid('Invalid paymentId UUID'),
  }),
};

module.exports = {
  createSubscriptionSchema,
  verifyPaymentSchema,
  paymentHistorySchema,
  getPaymentSchema,
};

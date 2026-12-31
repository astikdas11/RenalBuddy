const env = require('../../config/env');
const { prisma } = require('../../config/database');
const razorpayAdapter = require('../../integrations/razorpay/razorpay.adapter');
const { verifySubscriptionPaymentSignature } = require('../../integrations/razorpay/razorpay.crypto');
const lifecycleService = require('../subscriptions/subscription.lifecycle.service');
const subRepo = require('../subscriptions/subscription.repository');
const paymentRepo = require('./payment.repository');
const {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
} = require('../../utils/errors');

async function createSubscription({ userId, planId }) {
  await lifecycleService.reconcileUserSubscription(userId);

  const plan = await prisma.plan.findFirst({
    where: { id: planId, isActive: true },
  });
  if (!plan) {
    throw new NotFoundError('Plan not found.', 'PLAN_NOT_FOUND');
  }
  if (plan.code === 'FREE' || plan.amountPaise <= 0) {
    throw new BadRequestError('Cannot purchase Free plan.', 'CANNOT_PURCHASE_FREE_PLAN');
  }

  const subs = await subRepo.getUserSubscriptions(userId);
  const activePaid = subs.find(
    (s) => (s.status === 'ACTIVE' || s.status === 'GRACE_PERIOD') && s.plan.code !== 'FREE'
  );
  if (activePaid) {
    throw new ConflictError(
      'You already have an active paid subscription. Use /subscriptions/upgrade or /subscriptions/downgrade.',
      'ACTIVE_PAID_SUBSCRIPTION_EXISTS'
    );
  }

  const totalCount = plan.billingCycle === 'YEARLY' ? 10 : 120;
  const rzpSub = await razorpayAdapter.createSubscription({
    planId: plan.razorpayPlanId,
    totalCount,
    notes: {
      internalUserId: userId,
      targetPlanSku: plan.sku,
    },
  });

  const pendingSub = await prisma.subscription.create({
    data: {
      userId,
      planId: plan.id,
      status: 'PENDING_AUTH',
      source: 'RAZORPAY_SUBSCRIPTION',
      razorpaySubscriptionId: rzpSub.id,
      razorpayStatus: rzpSub.status || 'created',
      razorpayShortUrl: rzpSub.short_url || null,
      autoRenew: true,
      totalCount,
    },
  });

  return {
    internalSubscriptionId: pendingSub.id,
    razorpaySubscriptionId: rzpSub.id,
    shortUrl: rzpSub.short_url || null,
    razorpayKeyId: env.RAZORPAY_KEY_ID,
    amountPaise: plan.amountPaise,
    currency: plan.currency,
  };
}

async function verifyPayment({
  userId,
  razorpay_payment_id: razorpayPaymentId,
  razorpay_subscription_id: razorpaySubscriptionId,
  razorpay_signature: razorpaySignature,
  ipAddress,
  correlationId,
}) {
  const dbSub = await prisma.subscription.findUnique({
    where: { razorpaySubscriptionId },
    include: { plan: true },
  });

  if (!dbSub) {
    throw new NotFoundError('Subscription not found.', 'SUBSCRIPTION_NOT_FOUND');
  }
  if (dbSub.userId !== userId) {
    throw new ForbiddenError('You do not own this subscription.', 'FORBIDDEN_SUBSCRIPTION_ACCESS');
  }

  // Always use the DB-stored razorpaySubscriptionId for HMAC calculation
  const isValidSig = verifySubscriptionPaymentSignature({
    razorpayPaymentId,
    dbRazorpaySubscriptionId: dbSub.razorpaySubscriptionId,
    razorpaySignature,
  });

  if (!isValidSig) {
    await prisma.auditLog.create({
      data: {
        userId,
        actorType: 'USER',
        action: 'SECURITY_INVALID_PAYMENT_SIGNATURE',
        resourceType: 'SUBSCRIPTION',
        resourceId: dbSub.id,
        ipAddress,
        correlationId,
        details: { razorpayPaymentId, razorpaySubscriptionId },
      },
    });
    throw new BadRequestError('Invalid payment signature.', 'INVALID_PAYMENT_SIGNATURE');
  }

  // Server-to-server authoritative check against Razorpay
  const [rzpPayment, rzpSub] = await Promise.all([
    razorpayAdapter.fetchPayment(razorpayPaymentId),
    razorpayAdapter.fetchSubscription(dbSub.razorpaySubscriptionId),
  ]);

  if (!rzpPayment || rzpPayment.status !== 'captured') {
    throw new BadRequestError('Payment is not captured.', 'PAYMENT_NOT_CAPTURED');
  }
  if (rzpPayment.amount !== dbSub.plan.amountPaise) {
    throw new BadRequestError('Payment amount mismatch.', 'PAYMENT_AMOUNT_MISMATCH');
  }

  const periodStart = rzpSub?.current_start ? new Date(rzpSub.current_start * 1000) : null;
  const periodEnd = rzpSub?.current_end ? new Date(rzpSub.current_end * 1000) : null;

  const result = await lifecycleService.activatePaidSubscription({
    userId,
    targetSubscriptionId: dbSub.id,
    razorpayPaymentId,
    razorpayOrderId: rzpPayment.order_id || null,
    razorpayInvoiceId: rzpPayment.invoice_id || null,
    razorpaySignature,
    amountPaise: rzpPayment.amount,
    currency: rzpPayment.currency || 'INR',
    method: rzpPayment.method || null,
    verificationSource: 'API_VERIFY_AND_FETCH',
    periodStart,
    periodEnd,
    paidCount: rzpSub?.paid_count || 1,
    razorpayStatus: rzpSub?.status || 'active',
    correlationId,
  });

  return {
    verified: true,
    paymentId: result.payment ? result.payment.id : null,
    subscription: {
      id: result.subscription.id,
      planCode: dbSub.plan.code,
      sku: dbSub.plan.sku,
      status: result.subscription.status,
      currentPeriodStart: result.subscription.currentPeriodStart,
      currentPeriodEnd: result.subscription.currentPeriodEnd,
    },
  };
}

async function getPaymentHistory(userId, query) {
  return paymentRepo.getUserPayments(userId, query);
}

async function getPaymentById(userId, paymentId) {
  const payment = await paymentRepo.getUserPaymentById(userId, paymentId);
  if (!payment) {
    throw new NotFoundError('Payment not found.', 'PAYMENT_NOT_FOUND');
  }
  return payment;
}

module.exports = {
  createSubscription,
  verifyPayment,
  getPaymentHistory,
  getPaymentById,
};

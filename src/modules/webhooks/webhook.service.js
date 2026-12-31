const { prisma } = require('../../config/database');
const logger = require('../../config/logger');
const { verifyWebhookSignature } = require('../../integrations/razorpay/razorpay.crypto');
const lifecycleService = require('../subscriptions/subscription.lifecycle.service');
const { BadRequestError } = require('../../utils/errors');

function buildSemanticIdempotencyKey(eventType, payload) {
  const subEntity = payload?.payload?.subscription?.entity;
  const payEntity = payload?.payload?.payment?.entity;

  if (payEntity?.id && (eventType === 'subscription.charged' || eventType === 'payment.failed')) {
    return `${eventType}:${payEntity.id}`;
  }
  if (subEntity?.id) {
    const paidCount = subEntity.paid_count ?? 0;
    const status = subEntity.status ?? 'unknown';
    return `${eventType}:${subEntity.id}:${paidCount}:${status}`;
  }
  return null;
}

async function processRazorpayWebhook({ rawBody, signature, eventId, payload, correlationId }) {
  if (!verifyWebhookSignature({ rawBody, signature })) {
    logger.warn({ module: 'webhook', correlationId, eventId }, 'Invalid Razorpay webhook signature');
    throw new BadRequestError('Invalid webhook signature.', 'INVALID_WEBHOOK_SIGNATURE');
  }

  const eventType = payload?.event || 'unknown';
  const subEntity = payload?.payload?.subscription?.entity || null;
  const payEntity = payload?.payload?.payment?.entity || null;
  const razorpaySubscriptionId = subEntity?.id || payEntity?.subscription_id || null;
  const razorpayPaymentId = payEntity?.id || null;
  const effectiveEventId = eventId || `no_evt_id_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

  // Layer 1 Idempotency: Unique razorpayEventId
  let webhookRecord;
  try {
    webhookRecord = await prisma.webhookEvent.create({
      data: {
        provider: 'RAZORPAY',
        razorpayEventId: effectiveEventId,
        eventType,
        razorpaySubscriptionId,
        razorpayPaymentId,
        status: 'RECEIVED',
        payload,
      },
    });
  } catch (err) {
    if (err.code === 'P2002') {
      return { received: true, status: 'DUPLICATE_EVENT_ID' };
    }
    throw err;
  }

  // Layer 2 Idempotency: Semantic business key (handles manual Razorpay retries with new event IDs)
  const semanticKey = buildSemanticIdempotencyKey(eventType, payload);
  if (semanticKey) {
    const existingSemantic = await prisma.webhookEvent.findUnique({
      where: { idempotencyKey: semanticKey },
    });
    if (existingSemantic) {
      await prisma.webhookEvent.update({
        where: { id: webhookRecord.id },
        data: { status: 'DUPLICATE_SEMANTIC', processedAt: new Date() },
      });
      return { received: true, status: 'DUPLICATE_SEMANTIC' };
    }

    try {
      await prisma.webhookEvent.update({
        where: { id: webhookRecord.id },
        data: { idempotencyKey: semanticKey },
      });
    } catch (err) {
      if (err.code === 'P2002') {
        await prisma.webhookEvent.update({
          where: { id: webhookRecord.id },
          data: { status: 'DUPLICATE_SEMANTIC', processedAt: new Date() },
        });
        return { received: true, status: 'DUPLICATE_SEMANTIC' };
      }
      throw err;
    }
  }

  try {
    if (!razorpaySubscriptionId) {
      await prisma.webhookEvent.update({
        where: { id: webhookRecord.id },
        data: { status: 'IGNORED', processedAt: new Date() },
      });
      return { received: true, status: 'IGNORED' };
    }

    const dbSub = await prisma.subscription.findUnique({
      where: { razorpaySubscriptionId },
      include: { plan: true },
    });

    if (!dbSub) {
      await prisma.webhookEvent.update({
        where: { id: webhookRecord.id },
        data: { status: 'IGNORED', errorMessage: 'Subscription not found in DB', processedAt: new Date() },
      });
      return { received: true, status: 'IGNORED' };
    }

    let finalStatus = 'PROCESSED';

    switch (eventType) {
      case 'subscription.authenticated': {
        // Monotonic guard: never regress an already ACTIVE/GRACE_PERIOD subscription
        if (dbSub.status === 'PENDING_AUTH') {
          await prisma.subscription.update({
            where: { id: dbSub.id },
            data: {
              razorpayStatus: 'authenticated',
              paymentMethod: subEntity?.payment_method || payEntity?.method || dbSub.paymentMethod,
            },
          });
        } else {
          finalStatus = 'IGNORED';
        }
        break;
      }

      case 'subscription.charged':
      case 'subscription.activated': {
        const periodStart = subEntity?.current_start ? new Date(subEntity.current_start * 1000) : null;
        const periodEnd = subEntity?.current_end ? new Date(subEntity.current_end * 1000) : null;

        if (eventType === 'subscription.activated' && !payEntity?.id && dbSub.status === 'ACTIVE') {
          finalStatus = 'IGNORED';
          break;
        }

        await lifecycleService.activatePaidSubscription({
          userId: dbSub.userId,
          targetSubscriptionId: dbSub.id,
          razorpayPaymentId: payEntity?.id || null,
          razorpayOrderId: payEntity?.order_id || null,
          razorpayInvoiceId: payEntity?.invoice_id || null,
          amountPaise: payEntity?.amount ?? dbSub.plan.amountPaise,
          currency: payEntity?.currency || 'INR',
          method: payEntity?.method || subEntity?.payment_method || null,
          verificationSource: 'WEBHOOK',
          periodStart,
          periodEnd,
          paidCount: subEntity?.paid_count || dbSub.paidCount + 1,
          razorpayStatus: subEntity?.status || 'active',
          correlationId,
        });
        break;
      }

      case 'subscription.pending':
      case 'subscription.halted':
      case 'payment.failed': {
        await lifecycleService.handleRenewalFailure({
          userId: dbSub.userId,
          subscriptionId: dbSub.id,
          razorpayPaymentId: payEntity?.id || null,
          razorpayOrderId: payEntity?.order_id || null,
          razorpayInvoiceId: payEntity?.invoice_id || null,
          amountPaise: payEntity?.amount ?? dbSub.plan.amountPaise,
          failureCode: payEntity?.error_code || null,
          failureReason: payEntity?.error_description || eventType,
          razorpayStatus: subEntity?.status || (eventType === 'subscription.halted' ? 'halted' : 'pending'),
          correlationId,
        });
        break;
      }

      case 'subscription.completed': {
        await prisma.subscription.update({
          where: { id: dbSub.id },
          data: { razorpayStatus: 'completed', autoRenew: false },
        });
        break;
      }

      case 'subscription.paused': {
        await prisma.subscription.update({
          where: { id: dbSub.id },
          data: { razorpayStatus: 'paused' },
        });
        break;
      }

      case 'subscription.resumed': {
        await prisma.subscription.update({
          where: { id: dbSub.id },
          data: { razorpayStatus: 'active' },
        });
        break;
      }

      case 'subscription.cancelled': {
        await prisma.subscription.update({
          where: { id: dbSub.id },
          data: { razorpayStatus: 'cancelled', autoRenew: false },
        });
        break;
      }

      case 'subscription.updated': {
        await prisma.subscription.update({
          where: { id: dbSub.id },
          data: { razorpayStatus: subEntity?.status || dbSub.razorpayStatus },
        });
        break;
      }

      default:
        finalStatus = 'IGNORED';
    }

    await prisma.webhookEvent.update({
      where: { id: webhookRecord.id },
      data: { status: finalStatus, processedAt: new Date() },
    });

    return { received: true, status: finalStatus };
  } catch (err) {
    await prisma.webhookEvent.update({
      where: { id: webhookRecord.id },
      data: { status: 'FAILED', errorMessage: err.message },
    }).catch(() => {});
    throw err;
  }
}

module.exports = { processRazorpayWebhook };

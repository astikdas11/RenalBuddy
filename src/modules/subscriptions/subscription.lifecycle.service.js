const env = require('../../config/env');
const { prisma } = require('../../config/database');
const razorpayAdapter = require('../../integrations/razorpay/razorpay.adapter');
const {
  BadRequestError,
  ConflictError,
  NotFoundError,
} = require('../../utils/errors');
const subRepo = require('./subscription.repository');

function computePeriodEnd(startDate, plan) {
  if (!plan.durationDays) return null;
  return new Date(startDate.getTime() + plan.durationDays * 24 * 60 * 60 * 1000);
}

/**
 * Dual-layer expiry & resumption reconciler.
 * Safe to call from both node-cron jobs and read-time API endpoints.
 * @param {string} userId
 */
async function reconcileUserSubscription(userId) {
  const now = new Date();
  const subs = await subRepo.getUserSubscriptions(userId);

  const needsWork = subs.some(
    (s) =>
      (s.status === 'GRACE_PERIOD' && s.gracePeriodEndsAt && s.gracePeriodEndsAt <= now) ||
      (s.status === 'ACTIVE' && s.currentPeriodEnd && s.currentPeriodEnd <= now) ||
      (s.status === 'SCHEDULED' && s.scheduledStartAt && s.scheduledStartAt <= now)
  );

  if (!needsWork) {
    return;
  }

  let resumeRazorpaySubId = null;

  await prisma.$transaction(async (tx) => {
    const lockedSubs = await subRepo.lockUserSubscriptions(tx, userId);
    const txNow = new Date();

    for (const sub of lockedSubs) {
      if (sub.status === 'GRACE_PERIOD' && sub.gracePeriodEndsAt && sub.gracePeriodEndsAt <= txNow) {
        await tx.subscription.update({
          where: { id: sub.id },
          data: { status: 'EXPIRED', endedAt: txNow, autoRenew: false },
        });
        await tx.subscriptionHistory.create({
          data: {
            userId,
            subscriptionId: sub.id,
            eventType: 'GRACE_PERIOD_EXPIRED_DOWNGRADED',
            fromStatus: 'GRACE_PERIOD',
            toStatus: 'EXPIRED',
            fromPlanId: sub.planId,
            reason: 'GRACE_PERIOD_ELAPSED',
          },
        });
        sub.status = 'EXPIRED';
      } else if (sub.status === 'ACTIVE' && sub.currentPeriodEnd && sub.currentPeriodEnd <= txNow) {
        await tx.subscription.update({
          where: { id: sub.id },
          data: { status: 'EXPIRED', endedAt: txNow, autoRenew: false },
        });
        await tx.subscriptionHistory.create({
          data: {
            userId,
            subscriptionId: sub.id,
            eventType: 'SUBSCRIPTION_EXPIRED',
            fromStatus: 'ACTIVE',
            toStatus: 'EXPIRED',
            fromPlanId: sub.planId,
            reason: 'PERIOD_ENDED',
          },
        });
        sub.status = 'EXPIRED';
      }
    }

    const hasEffective = lockedSubs.some((s) => s.status === 'ACTIVE' || s.status === 'GRACE_PERIOD');
    if (hasEffective) {
      return;
    }

    // 1. Check SCHEDULED subscription ready to activate
    const scheduled = lockedSubs.find(
      (s) => s.status === 'SCHEDULED' && s.scheduledStartAt && s.scheduledStartAt <= txNow
    );
    if (scheduled) {
      const periodEnd = computePeriodEnd(txNow, scheduled.plan);
      await tx.subscription.update({
        where: { id: scheduled.id },
        data: {
          status: 'ACTIVE',
          currentPeriodStart: txNow,
          currentPeriodEnd: periodEnd,
          scheduledStartAt: null,
        },
      });
      await tx.subscriptionHistory.create({
        data: {
          userId,
          subscriptionId: scheduled.id,
          eventType: 'SCHEDULED_PLAN_ACTIVATED',
          fromStatus: 'SCHEDULED',
          toStatus: 'ACTIVE',
          toPlanId: scheduled.planId,
          reason: 'SCHEDULED_DOWNGRADE_EFFECTIVE',
        },
      });
      return;
    }

    // 2. Check SUSPENDED paid subscription with remainingSeconds > 0 (highest tierLevel first)
    const suspendedCandidates = lockedSubs
      .filter((s) => s.status === 'SUSPENDED' && s.remainingSeconds > 0)
      .sort((a, b) => b.plan.tierLevel - a.plan.tierLevel);

    if (suspendedCandidates.length > 0) {
      const toResume = suspendedCandidates[0];
      const resumedEnd = new Date(txNow.getTime() + toResume.remainingSeconds * 1000);
      const preservedSeconds = toResume.remainingSeconds;

      await tx.subscription.update({
        where: { id: toResume.id },
        data: {
          status: 'ACTIVE',
          currentPeriodStart: txNow,
          currentPeriodEnd: resumedEnd,
          remainingSeconds: 0,
          suspendedAt: null,
        },
      });
      await tx.subscriptionHistory.create({
        data: {
          userId,
          subscriptionId: toResume.id,
          eventType: 'PRO_RESUMED',
          fromStatus: 'SUSPENDED',
          toStatus: 'ACTIVE',
          toPlanId: toResume.planId,
          remainingSecondsSnapshot: preservedSeconds,
          reason: 'HIGHER_TIER_EXPIRED',
        },
      });

      if (toResume.razorpaySubscriptionId && toResume.razorpayStatus === 'paused') {
        resumeRazorpaySubId = toResume.razorpaySubscriptionId;
      }
      return;
    }

    // 3. Fallback to FREE plan
    const freePlan = await tx.plan.findUnique({ where: { sku: 'FREE_LIFETIME' } });
    if (freePlan) {
      const freeSub = await tx.subscription.create({
        data: {
          userId,
          planId: freePlan.id,
          status: 'ACTIVE',
          source: 'SYSTEM_DEFAULT',
          autoRenew: false,
          currentPeriodStart: txNow,
          currentPeriodEnd: null,
        },
      });
      await tx.subscriptionHistory.create({
        data: {
          userId,
          subscriptionId: freeSub.id,
          eventType: 'ASSIGNED_FREE_FALLBACK',
          fromStatus: null,
          toStatus: 'ACTIVE',
          toPlanId: freePlan.id,
          reason: 'PAID_PLAN_ENDED',
        },
      });
    }
  });

  if (resumeRazorpaySubId) {
    await razorpayAdapter.resumeSubscription(resumeRazorpaySubId);
  }
}

/**
 * Authoritative idempotent activation & renewal handler called by WebhookService & PaymentService.
 */
async function activatePaidSubscription({
  userId,
  targetSubscriptionId,
  razorpayPaymentId,
  razorpayOrderId = null,
  razorpayInvoiceId = null,
  razorpaySignature = null,
  amountPaise,
  currency = 'INR',
  method = null,
  verificationSource,
  periodStart = null,
  periodEnd = null,
  paidCount = 1,
  razorpayStatus = 'active',
  correlationId = null,
}) {
  let pauseRazorpaySubId = null;

  const result = await prisma.$transaction(async (tx) => {
    const lockedSubs = await subRepo.lockUserSubscriptions(tx, userId);
    const now = new Date();

    if (razorpayPaymentId) {
      const existingPayment = await tx.payment.findUnique({
        where: { razorpayPaymentId },
      });
      if (existingPayment && existingPayment.status === 'CAPTURED') {
        const currentSub = lockedSubs.find((s) => s.id === targetSubscriptionId);
        return { alreadyProcessed: true, subscription: currentSub, payment: existingPayment };
      }
    }

    const targetSub = lockedSubs.find((s) => s.id === targetSubscriptionId);
    if (!targetSub) {
      throw new NotFoundError('Subscription not found.', 'SUBSCRIPTION_NOT_FOUND');
    }

    const effectiveStart = periodStart || now;
    const effectiveEnd = periodEnd || computePeriodEnd(effectiveStart, targetSub.plan);

    const isRenewal = targetSub.status === 'ACTIVE' || targetSub.status === 'GRACE_PERIOD';

    if (
      isRenewal &&
      targetSub.currentPeriodEnd &&
      effectiveEnd &&
      targetSub.currentPeriodEnd >= effectiveEnd &&
      targetSub.status === 'ACTIVE'
    ) {
      return { alreadyProcessed: true, subscription: targetSub, payment: null };
    }

    let isUpgrade = false;
    const previousStatus = targetSub.status;

    if (!isRenewal) {
      const currentEffective = lockedSubs.find(
        (s) => (s.status === 'ACTIVE' || s.status === 'GRACE_PERIOD') && s.id !== targetSub.id
      );

      if (currentEffective) {
        if (currentEffective.plan.code === 'FREE') {
          await tx.subscription.update({
            where: { id: currentEffective.id },
            data: { status: 'SUPERSEDED', endedAt: now, autoRenew: false },
          });
          await tx.subscriptionHistory.create({
            data: {
              userId,
              subscriptionId: currentEffective.id,
              eventType: 'SUPERSEDED_BY_PAID_PLAN',
              fromStatus: currentEffective.status,
              toStatus: 'SUPERSEDED',
              fromPlanId: currentEffective.planId,
              toPlanId: targetSub.planId,
              reason: 'UPGRADED_FROM_FREE',
            },
          });
        } else if (currentEffective.plan.tierLevel < targetSub.plan.tierLevel) {
          isUpgrade = true;
          const remainingSeconds = currentEffective.currentPeriodEnd
            ? Math.max(0, Math.floor((currentEffective.currentPeriodEnd.getTime() - now.getTime()) / 1000))
            : 0;

          await tx.subscription.update({
            where: { id: currentEffective.id },
            data: {
              status: 'SUSPENDED',
              suspendedAt: now,
              remainingSeconds,
            },
          });
          await tx.subscriptionHistory.create({
            data: {
              userId,
              subscriptionId: currentEffective.id,
              eventType: 'SUSPENDED_FOR_UPGRADE',
              fromStatus: currentEffective.status,
              toStatus: 'SUSPENDED',
              fromPlanId: currentEffective.planId,
              toPlanId: targetSub.planId,
              remainingSecondsSnapshot: remainingSeconds,
              reason: 'UPGRADED_TO_HIGHER_TIER',
            },
          });

          if (currentEffective.razorpaySubscriptionId && currentEffective.razorpayStatus === 'active') {
            pauseRazorpaySubId = currentEffective.razorpaySubscriptionId;
          }
        } else {
          await tx.subscription.update({
            where: { id: currentEffective.id },
            data: { status: 'SUPERSEDED', endedAt: now, autoRenew: false },
          });
          await tx.subscriptionHistory.create({
            data: {
              userId,
              subscriptionId: currentEffective.id,
              eventType: 'SUPERSEDED',
              fromStatus: currentEffective.status,
              toStatus: 'SUPERSEDED',
              fromPlanId: currentEffective.planId,
              toPlanId: targetSub.planId,
              reason: 'REPLACED_BY_NEW_SUBSCRIPTION',
            },
          });
        }
      }
    }

    const updatedSub = await tx.subscription.update({
      where: { id: targetSub.id },
      data: {
        status: 'ACTIVE',
        razorpayStatus,
        paymentMethod: method || targetSub.paymentMethod,
        paidCount: paidCount || targetSub.paidCount + 1,
        currentPeriodStart: effectiveStart,
        currentPeriodEnd: effectiveEnd,
        gracePeriodStartedAt: null,
        gracePeriodEndsAt: null,
        failedRenewalCount: 0,
        endedAt: null,
        version: { increment: 1 },
      },
      include: { plan: true },
    });

    const payment = await tx.payment.create({
      data: {
        userId,
        subscriptionId: targetSub.id,
        razorpayPaymentId,
        razorpayOrderId,
        razorpayInvoiceId,
        razorpaySignature,
        amountPaise: amountPaise ?? targetSub.plan.amountPaise,
        currency,
        status: 'CAPTURED',
        method,
        verificationSource,
        capturedAt: now,
      },
    });

    const txType = isRenewal
      ? 'SUBSCRIPTION_RENEWAL'
      : isUpgrade
      ? 'SUBSCRIPTION_UPGRADE'
      : 'SUBSCRIPTION_INITIAL';

    await tx.transaction.create({
      data: {
        userId,
        subscriptionId: targetSub.id,
        paymentId: payment.id,
        type: txType,
        status: 'SUCCESS',
        amountPaise: payment.amountPaise,
        currency,
        description: `${targetSub.plan.name} - ${txType}`,
        metadata: { razorpayPaymentId, paidCount: updatedSub.paidCount },
      },
    });

    const historyEvent = isRenewal
      ? previousStatus === 'GRACE_PERIOD'
        ? 'GRACE_PERIOD_RECOVERED'
        : 'RENEWAL_SUCCEEDED'
      : 'SUBSCRIPTION_ACTIVATED';

    await tx.subscriptionHistory.create({
      data: {
        userId,
        subscriptionId: targetSub.id,
        eventType: historyEvent,
        fromStatus: previousStatus,
        toStatus: 'ACTIVE',
        toPlanId: targetSub.planId,
        reason: verificationSource,
      },
    });

    await tx.auditLog.create({
      data: {
        userId,
        actorType: verificationSource === 'WEBHOOK' ? 'WEBHOOK' : 'USER',
        action: historyEvent,
        resourceType: 'SUBSCRIPTION',
        resourceId: targetSub.id,
        correlationId,
        details: { razorpayPaymentId, amountPaise: payment.amountPaise },
      },
    });

    return { alreadyProcessed: false, subscription: updatedSub, payment };
  });

  if (pauseRazorpaySubId) {
    await razorpayAdapter.pauseSubscription(pauseRazorpaySubId);
  }

  return result;
}

/**
 * Handles failed renewal webhooks (subscription.pending / payment.failed / subscription.halted).
 * Starts 72h grace period on first failure; never extends gracePeriodEndsAt on retries.
 */
async function handleRenewalFailure({
  userId,
  subscriptionId,
  razorpayPaymentId = null,
  razorpayOrderId = null,
  razorpayInvoiceId = null,
  amountPaise,
  failureCode = null,
  failureReason = null,
  razorpayStatus = 'pending',
  correlationId = null,
}) {
  return prisma.$transaction(async (tx) => {
    const lockedSubs = await subRepo.lockUserSubscriptions(tx, userId);
    const sub = lockedSubs.find((s) => s.id === subscriptionId);
    if (!sub) return null;

    const now = new Date();

    if (razorpayPaymentId) {
      const existing = await tx.payment.findUnique({ where: { razorpayPaymentId } });
      if (!existing) {
        const failedPayment = await tx.payment.create({
          data: {
            userId,
            subscriptionId: sub.id,
            razorpayPaymentId,
            razorpayOrderId,
            razorpayInvoiceId,
            amountPaise: amountPaise ?? sub.plan.amountPaise,
            currency: 'INR',
            status: 'FAILED',
            verificationSource: 'WEBHOOK',
            failureCode,
            failureReason,
          },
        });
        await tx.transaction.create({
          data: {
            userId,
            subscriptionId: sub.id,
            paymentId: failedPayment.id,
            type: 'RENEWAL_FAILED',
            status: 'FAILED',
            amountPaise: failedPayment.amountPaise,
            currency: 'INR',
            description: `${sub.plan.name} - Renewal payment failed`,
            metadata: { failureCode, failureReason },
          },
        });
      }
    }

    if (sub.status === 'ACTIVE') {
      const graceEndsAt = new Date(now.getTime() + env.GRACE_PERIOD_DAYS * 24 * 60 * 60 * 1000);
      const updated = await tx.subscription.update({
        where: { id: sub.id },
        data: {
          status: 'GRACE_PERIOD',
          razorpayStatus,
          gracePeriodStartedAt: now,
          gracePeriodEndsAt: graceEndsAt,
          failedRenewalCount: { increment: 1 },
          version: { increment: 1 },
        },
      });
      await tx.subscriptionHistory.create({
        data: {
          userId,
          subscriptionId: sub.id,
          eventType: 'ENTERED_GRACE_PERIOD',
          fromStatus: 'ACTIVE',
          toStatus: 'GRACE_PERIOD',
          fromPlanId: sub.planId,
          reason: failureReason || 'RENEWAL_PAYMENT_FAILED',
          metadata: { gracePeriodEndsAt: graceEndsAt.toISOString() },
        },
      });
      await tx.auditLog.create({
        data: {
          userId,
          actorType: 'WEBHOOK',
          action: 'ENTERED_GRACE_PERIOD',
          resourceType: 'SUBSCRIPTION',
          resourceId: sub.id,
          correlationId,
          details: { gracePeriodEndsAt: graceEndsAt.toISOString() },
        },
      });
      return updated;
    }

    if (sub.status === 'GRACE_PERIOD') {
      return tx.subscription.update({
        where: { id: sub.id },
        data: {
          razorpayStatus,
          failedRenewalCount: { increment: 1 },
          version: { increment: 1 },
        },
      });
    }

    return sub;
  });
}

async function getCurrentSubscriptionSnapshot(userId) {
  await reconcileUserSubscription(userId);
  const subs = await subRepo.getUserSubscriptions(userId);

  const effective = subs.find((s) => s.status === 'ACTIVE' || s.status === 'GRACE_PERIOD') || null;
  const suspended = subs.filter((s) => s.status === 'SUSPENDED');
  const scheduled = subs.find((s) => s.status === 'SCHEDULED') || null;

  return {
    effectiveSubscription: effective
      ? {
          id: effective.id,
          planCode: effective.plan.code,
          sku: effective.plan.sku,
          status: effective.status,
          autoRenew: effective.autoRenew,
          currentPeriodStart: effective.currentPeriodStart,
          currentPeriodEnd: effective.currentPeriodEnd,
          gracePeriodStartedAt: effective.gracePeriodStartedAt,
          gracePeriodEndsAt: effective.gracePeriodEndsAt,
          entitlements: effective.plan.entitlements,
        }
      : null,
    suspendedSubscriptions: suspended.map((s) => ({
      id: s.id,
      planCode: s.plan.code,
      sku: s.plan.sku,
      status: s.status,
      remainingSeconds: s.remainingSeconds,
      suspendedAt: s.suspendedAt,
    })),
    scheduledSubscription: scheduled
      ? {
          id: scheduled.id,
          planCode: scheduled.plan.code,
          sku: scheduled.plan.sku,
          status: scheduled.status,
          scheduledStartAt: scheduled.scheduledStartAt,
        }
      : null,
  };
}

async function initiateUpgrade({ userId, targetPlanId, upgradeMode = 'SINGLE_CYCLE' }) {
  await reconcileUserSubscription(userId);

  const targetPlan = await prisma.plan.findFirst({
    where: { id: targetPlanId, isActive: true },
  });
  if (!targetPlan) {
    throw new NotFoundError('Target plan not found.', 'PLAN_NOT_FOUND');
  }
  if (targetPlan.code === 'FREE' || targetPlan.amountPaise <= 0) {
    throw new BadRequestError('Cannot upgrade to Free plan.', 'INVALID_UPGRADE_TARGET');
  }

  const subs = await subRepo.getUserSubscriptions(userId);
  const currentEffective = subs.find((s) => s.status === 'ACTIVE' || s.status === 'GRACE_PERIOD');
  if (!currentEffective) {
    throw new BadRequestError('No active subscription found.', 'NO_ACTIVE_SUBSCRIPTION');
  }
  if (targetPlan.tierLevel <= currentEffective.plan.tierLevel) {
    throw new BadRequestError('Target plan must be a higher tier than your current plan.', 'INVALID_UPGRADE_TARGET');
  }

  const existingPending = subs.find(
    (s) => s.status === 'PENDING_AUTH' && s.planId === targetPlan.id
  );
  if (existingPending) {
    throw new ConflictError('A pending upgrade payment already exists for this plan.', 'PENDING_PAYMENT_EXISTS');
  }

  const isPaidUpgrade = currentEffective.plan.code !== 'FREE';
  const totalCount = isPaidUpgrade && upgradeMode === 'SINGLE_CYCLE'
    ? 1
    : targetPlan.billingCycle === 'YEARLY'
    ? 10
    : 120;

  const rzpSub = await razorpayAdapter.createSubscription({
    planId: targetPlan.razorpayPlanId,
    totalCount,
    notes: {
      internalUserId: userId,
      targetPlanSku: targetPlan.sku,
      upgradeMode,
    },
  });

  const pendingSub = await prisma.subscription.create({
    data: {
      userId,
      planId: targetPlan.id,
      status: 'PENDING_AUTH',
      source: 'RAZORPAY_SUBSCRIPTION',
      razorpaySubscriptionId: rzpSub.id,
      razorpayStatus: rzpSub.status || 'created',
      razorpayShortUrl: rzpSub.short_url || null,
      autoRenew: totalCount > 1,
      totalCount,
    },
  });

  return {
    internalSubscriptionId: pendingSub.id,
    razorpaySubscriptionId: rzpSub.id,
    shortUrl: rzpSub.short_url || null,
    razorpayKeyId: env.RAZORPAY_KEY_ID,
    plan: {
      sku: targetPlan.sku,
      amountPaise: targetPlan.amountPaise,
      currency: targetPlan.currency,
    },
  };
}

async function scheduleDowngrade({ userId, targetPlanId }) {
  await reconcileUserSubscription(userId);

  const targetPlan = await prisma.plan.findFirst({
    where: { id: targetPlanId, isActive: true },
  });
  if (!targetPlan) {
    throw new NotFoundError('Target plan not found.', 'PLAN_NOT_FOUND');
  }

  const subs = await subRepo.getUserSubscriptions(userId);
  const currentEffective = subs.find((s) => s.status === 'ACTIVE');
  if (!currentEffective) {
    throw new BadRequestError('An active subscription is required to schedule a downgrade.', 'NO_ACTIVE_SUBSCRIPTION');
  }
  if (currentEffective.plan.code === 'FREE') {
    throw new BadRequestError('You are already on the Free plan.', 'ALREADY_ON_FREE_PLAN');
  }
  if (currentEffective.scheduledPlanId) {
    throw new ConflictError('A downgrade is already scheduled for this subscription.', 'DOWNGRADE_ALREADY_SCHEDULED');
  }

  const isLowerTier = targetPlan.tierLevel < currentEffective.plan.tierLevel;
  const isLowerCycleSameTier =
    targetPlan.tierLevel === currentEffective.plan.tierLevel &&
    currentEffective.plan.billingCycle === 'YEARLY' &&
    targetPlan.billingCycle === 'MONTHLY';

  if (!isLowerTier && !isLowerCycleSameTier) {
    throw new BadRequestError('Target plan must be a lower tier or shorter cycle.', 'INVALID_DOWNGRADE_TARGET');
  }

  const suspendedSameTarget = subs.find(
    (s) => s.status === 'SUSPENDED' && s.plan.code === targetPlan.code && s.remainingSeconds > 0
  );

  let requiresPaymentMethodSetup = false;

  if (currentEffective.razorpaySubscriptionId) {
    if (targetPlan.code === 'FREE' || suspendedSameTarget) {
      await razorpayAdapter.cancelSubscription(currentEffective.razorpaySubscriptionId, { cancelAtCycleEnd: 1 });
    } else if (currentEffective.paymentMethod === 'card' && targetPlan.razorpayPlanId) {
      const updatedRzp = await razorpayAdapter.updateSubscriptionPlan(currentEffective.razorpaySubscriptionId, {
        planId: targetPlan.razorpayPlanId,
        scheduleChangeAt: 'cycle_end',
      });
      if (!updatedRzp) {
        await razorpayAdapter.cancelSubscription(currentEffective.razorpaySubscriptionId, { cancelAtCycleEnd: 1 });
        requiresPaymentMethodSetup = true;
      }
    } else {
      await razorpayAdapter.cancelSubscription(currentEffective.razorpaySubscriptionId, { cancelAtCycleEnd: 1 });
      requiresPaymentMethodSetup = true;
    }
  }

  await prisma.$transaction(async (tx) => {
    await tx.subscription.update({
      where: { id: currentEffective.id },
      data: {
        autoRenew: false,
        scheduledPlanId: targetPlan.id,
      },
    });

    if (!suspendedSameTarget) {
      await tx.subscription.create({
        data: {
          userId,
          planId: targetPlan.id,
          status: 'SCHEDULED',
          source: targetPlan.code === 'FREE' ? 'SYSTEM_DEFAULT' : 'RAZORPAY_SUBSCRIPTION',
          autoRenew: false,
          scheduledStartAt: currentEffective.currentPeriodEnd,
        },
      });
    }

    await tx.subscriptionHistory.create({
      data: {
        userId,
        subscriptionId: currentEffective.id,
        eventType: 'DOWNGRADE_SCHEDULED',
        fromStatus: 'ACTIVE',
        toStatus: 'ACTIVE',
        fromPlanId: currentEffective.planId,
        toPlanId: targetPlan.id,
        reason: 'SCHEDULED_AT_PERIOD_END',
      },
    });
  });

  return {
    currentSubscriptionId: currentEffective.id,
    currentPlanCode: currentEffective.plan.code,
    effectiveUntil: currentEffective.currentPeriodEnd,
    scheduledTargetPlanCode: targetPlan.code,
    willResumeSuspendedSubscription: Boolean(suspendedSameTarget),
    requiresPaymentMethodSetup,
  };
}

module.exports = {
  computePeriodEnd,
  reconcileUserSubscription,
  activatePaidSubscription,
  handleRenewalFailure,
  getCurrentSubscriptionSnapshot,
  initiateUpgrade,
  scheduleDowngrade,
};

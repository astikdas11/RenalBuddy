const razorpayClient = require('../../config/razorpay');
const logger = require('../../config/logger');
const { BadGatewayError } = require('../../utils/errors');

/**
 * Gateway Adapter isolating all Razorpay SDK calls.
 */
class RazorpayAdapter {
  async createSubscription({ planId, totalCount, notes = {} }) {
    try {
      return await razorpayClient.subscriptions.create({
        plan_id: planId,
        total_count: totalCount,
        customer_notify: 1,
        notes,
      });
    } catch (err) {
      logger.error({ module: 'razorpay', action: 'createSubscription', errDesc: err?.error?.description || err.message }, 'Razorpay createSubscription failed');
      throw new BadGatewayError('Unable to create subscription with payment gateway. Please retry.');
    }
  }

  async fetchSubscription(razorpaySubscriptionId) {
    try {
      return await razorpayClient.subscriptions.fetch(razorpaySubscriptionId);
    } catch (err) {
      logger.error({ module: 'razorpay', action: 'fetchSubscription', razorpaySubscriptionId, errDesc: err?.error?.description || err.message }, 'Razorpay fetchSubscription failed');
      throw new BadGatewayError('Unable to verify subscription status with payment gateway.');
    }
  }

  async fetchPayment(razorpayPaymentId) {
    try {
      return await razorpayClient.payments.fetch(razorpayPaymentId);
    } catch (err) {
      logger.error({ module: 'razorpay', action: 'fetchPayment', razorpayPaymentId, errDesc: err?.error?.description || err.message }, 'Razorpay fetchPayment failed');
      throw new BadGatewayError('Unable to verify payment status with payment gateway.');
    }
  }

  async pauseSubscription(razorpaySubscriptionId) {
    try {
      return await razorpayClient.subscriptions.pause(razorpaySubscriptionId, { pause_at: 'now' });
    } catch (err) {
      logger.warn({ module: 'razorpay', action: 'pauseSubscription', razorpaySubscriptionId, errDesc: err?.error?.description || err.message }, 'Razorpay pauseSubscription failed');
      return null;
    }
  }

  async resumeSubscription(razorpaySubscriptionId) {
    try {
      return await razorpayClient.subscriptions.resume(razorpaySubscriptionId, { resume_at: 'now' });
    } catch (err) {
      logger.warn({ module: 'razorpay', action: 'resumeSubscription', razorpaySubscriptionId, errDesc: err?.error?.description || err.message }, 'Razorpay resumeSubscription failed');
      return null;
    }
  }

  async updateSubscriptionPlan(razorpaySubscriptionId, { planId, scheduleChangeAt = 'cycle_end' }) {
    try {
      return await razorpayClient.subscriptions.update(razorpaySubscriptionId, {
        plan_id: planId,
        schedule_change_at: scheduleChangeAt,
      });
    } catch (err) {
      logger.warn({ module: 'razorpay', action: 'updateSubscriptionPlan', razorpaySubscriptionId, errDesc: err?.error?.description || err.message }, 'Razorpay updateSubscriptionPlan failed');
      return null;
    }
  }

  async cancelSubscription(razorpaySubscriptionId, { cancelAtCycleEnd = 1 } = {}) {
    try {
      return await razorpayClient.subscriptions.cancel(razorpaySubscriptionId, cancelAtCycleEnd);
    } catch (err) {
      logger.warn({ module: 'razorpay', action: 'cancelSubscription', razorpaySubscriptionId, errDesc: err?.error?.description || err.message }, 'Razorpay cancelSubscription failed');
      return null;
    }
  }
}

module.exports = new RazorpayAdapter();

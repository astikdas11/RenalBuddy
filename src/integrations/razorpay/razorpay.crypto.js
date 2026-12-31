const env = require('../../config/env');
const { hmacSha256Hex, timingSafeEqualHex } = require('../../utils/crypto');

/**
 * Verifies Razorpay Subscription payment signature:
 * HMAC-SHA256(razorpay_payment_id + "|" + db_razorpay_subscription_id, RAZORPAY_KEY_SECRET)
 */
function verifySubscriptionPaymentSignature({ razorpayPaymentId, dbRazorpaySubscriptionId, razorpaySignature }) {
  if (!razorpayPaymentId || !dbRazorpaySubscriptionId || !razorpaySignature) {
    return false;
  }
  const expected = hmacSha256Hex(`${razorpayPaymentId}|${dbRazorpaySubscriptionId}`, env.RAZORPAY_KEY_SECRET);
  return timingSafeEqualHex(expected, razorpaySignature);
}

/**
 * Verifies Razorpay Order payment signature:
 * HMAC-SHA256(db_razorpay_order_id + "|" + razorpay_payment_id, RAZORPAY_KEY_SECRET)
 */
function verifyOrderPaymentSignature({ dbRazorpayOrderId, razorpayPaymentId, razorpaySignature }) {
  if (!dbRazorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
    return false;
  }
  const expected = hmacSha256Hex(`${dbRazorpayOrderId}|${razorpayPaymentId}`, env.RAZORPAY_KEY_SECRET);
  return timingSafeEqualHex(expected, razorpaySignature);
}

/**
 * Verifies Razorpay Webhook raw-body signature:
 * HMAC-SHA256(rawBody, RAZORPAY_WEBHOOK_SECRET)
 */
function verifyWebhookSignature({ rawBody, signature }) {
  if (!rawBody || !signature) {
    return false;
  }
  const expected = hmacSha256Hex(rawBody, env.RAZORPAY_WEBHOOK_SECRET);
  return timingSafeEqualHex(expected, signature);
}

module.exports = {
  verifySubscriptionPaymentSignature,
  verifyOrderPaymentSignature,
  verifyWebhookSignature,
};

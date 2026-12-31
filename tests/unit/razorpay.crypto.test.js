process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'postgresql://postgres:test@localhost:5432/test_db';
process.env.JWT_ACCESS_SECRET = 'a'.repeat(64);
process.env.JWT_REFRESH_SECRET = 'b'.repeat(64);
process.env.JWT_RESET_SECRET = 'c'.repeat(64);
process.env.OTP_HASH_SECRET = 'd'.repeat(64);
process.env.SMTP_USER = 'test@gmail.com';
process.env.SMTP_PASS = 'testpassword1234';
process.env.EMAIL_FROM = 'Test <test@gmail.com>';
process.env.RAZORPAY_KEY_ID = 'rzp_test_123456';
process.env.RAZORPAY_KEY_SECRET = 'test_rzp_secret_key_12345';
process.env.RAZORPAY_WEBHOOK_SECRET = 'test_rzp_webhook_secret_12345';

const crypto = require('crypto');
const {
  verifySubscriptionPaymentSignature,
  verifyOrderPaymentSignature,
  verifyWebhookSignature,
} = require('../../src/integrations/razorpay/razorpay.crypto');

describe('Razorpay Cryptographic Signature Verification', () => {
  test('verifies valid subscription payment signature (payment_id|subscription_id)', () => {
    const paymentId = 'pay_test_123';
    const subId = 'sub_test_456';
    const sig = crypto
      .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
      .update(`${paymentId}|${subId}`)
      .digest('hex');

    expect(
      verifySubscriptionPaymentSignature({
        razorpayPaymentId: paymentId,
        dbRazorpaySubscriptionId: subId,
        razorpaySignature: sig,
      })
    ).toBe(true);
  });

  test('rejects subscription signature with reversed order_id|payment_id formula', () => {
    const paymentId = 'pay_test_123';
    const subId = 'sub_test_456';
    const wrongSig = crypto
      .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
      .update(`${subId}|${paymentId}`)
      .digest('hex');

    expect(
      verifySubscriptionPaymentSignature({
        razorpayPaymentId: paymentId,
        dbRazorpaySubscriptionId: subId,
        razorpaySignature: wrongSig,
      })
    ).toBe(false);
  });

  test('verifies valid order payment signature (order_id|payment_id)', () => {
    const orderId = 'order_test_789';
    const paymentId = 'pay_test_123';
    const sig = crypto
      .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
      .update(`${orderId}|${paymentId}`)
      .digest('hex');

    expect(
      verifyOrderPaymentSignature({
        dbRazorpayOrderId: orderId,
        razorpayPaymentId: paymentId,
        razorpaySignature: sig,
      })
    ).toBe(true);
  });

  test('verifies raw-body webhook HMAC-SHA256 signature and rejects tampered payload', () => {
    const rawBody = Buffer.from(JSON.stringify({ event: 'subscription.charged', id: 'evt_1' }));
    const sig = crypto
      .createHmac('sha256', process.env.RAZORPAY_WEBHOOK_SECRET)
      .update(rawBody)
      .digest('hex');

    expect(verifyWebhookSignature({ rawBody, signature: sig })).toBe(true);

    const tamperedBody = Buffer.from(JSON.stringify({ event: 'subscription.charged', id: 'evt_2' }));
    expect(verifyWebhookSignature({ rawBody: tamperedBody, signature: sig })).toBe(false);
  });
});

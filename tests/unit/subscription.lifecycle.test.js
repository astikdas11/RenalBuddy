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

const { computePeriodEnd } = require('../../src/modules/subscriptions/subscription.lifecycle.service');
const { generateSixDigitOtp, hmacSha256Hex, timingSafeEqualHex } = require('../../src/utils/crypto');

describe('Subscription Lifecycle & Crypto Helpers', () => {
  test('computePeriodEnd adds durationDays in UTC accurately', () => {
    const start = new Date('2026-01-01T00:00:00.000Z');
    const monthlyEnd = computePeriodEnd(start, { durationDays: 30 });
    expect(monthlyEnd.toISOString()).toBe('2026-01-31T00:00:00.000Z');

    const yearlyEnd = computePeriodEnd(start, { durationDays: 365 });
    expect(yearlyEnd.toISOString()).toBe('2027-01-01T00:00:00.000Z');

    expect(computePeriodEnd(start, { durationDays: null })).toBeNull();
  });

  test('generateSixDigitOtp produces 6-digit numeric strings and HMAC verifies in constant time', () => {
    const otp = generateSixDigitOtp();
    expect(otp).toMatch(/^\d{6}$/);

    const hash = hmacSha256Hex(otp, process.env.OTP_HASH_SECRET);
    expect(timingSafeEqualHex(hash, hmacSha256Hex(otp, process.env.OTP_HASH_SECRET))).toBe(true);
    expect(timingSafeEqualHex(hash, hmacSha256Hex('000000', process.env.OTP_HASH_SECRET))).toBe(false);
  });
});

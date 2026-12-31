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

const request = require('supertest');
const app = require('../../src/app');

describe('Express App & Middleware Security', () => {
  test('GET /health returns 200 OK with X-Correlation-Id header', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
    expect(res.headers['x-correlation-id']).toBeDefined();
  });

  test('POST /api/v1/auth/register rejects weak password and invalid email with 400 VALIDATION_ERROR', async () => {
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({ name: 'A', email: 'bad-email', password: '123' });

    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });

  test('GET /api/v1/subscriptions/current without JWT returns 401 MISSING_TOKEN', async () => {
    const res = await request(app).get('/api/v1/subscriptions/current');
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('MISSING_TOKEN');
  });

  test('POST /api/v1/webhooks/razorpay rejects invalid signature with 400 INVALID_WEBHOOK_SIGNATURE', async () => {
    const res = await request(app)
      .post('/api/v1/webhooks/razorpay')
      .set('Content-Type', 'application/json')
      .set('X-Razorpay-Signature', 'tampered_signature')
      .set('x-razorpay-event-id', 'evt_invalid_1')
      .send(JSON.stringify({ event: 'subscription.charged' }));

    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_WEBHOOK_SIGNATURE');
  });
});

const swaggerJsdoc = require('swagger-jsdoc');
const env = require('./env');

const options = {
  definition: {
    openapi: '3.0.3',
    info: {
      title: 'Payment & Subscription Management Backend API',
      version: '1.0.0',
      description:
        'REST API for user authentication (OTP + JWT rotation), subscription lifecycle management (Free, Pro, Pro Plus), Razorpay billing, and idempotent webhooks.',
    },
    servers: [
      {
        url: `${env.API_BASE_URL}/api/v1`,
        description: 'Primary API v1 Server',
      },
    ],
    components: {
      securitySchemes: {
        BearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
        },
      },
    },
    paths: {
      '/auth/register': {
        post: {
          tags: ['Auth'],
          summary: 'Register a new user and send email verification OTP',
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['name', 'email', 'password'], properties: { name: { type: 'string' }, email: { type: 'string' }, password: { type: 'string' } } } } } },
          responses: { 201: { description: 'Registered; OTP sent' }, 409: { description: 'Email already registered or unverified' } },
        },
      },
      '/auth/verify-otp': {
        post: {
          tags: ['Auth'],
          summary: 'Verify email OTP and atomically activate Free plan',
          requestBody: { required: true, content: { 'application/json': { schema: { type: 'object', required: ['email', 'otp'], properties: { email: { type: 'string' }, otp: { type: 'string' } } } } } },
          responses: { 200: { description: 'Verified and tokens issued' } },
        },
      },
      '/auth/resend-otp': {
        post: {
          tags: ['Auth'],
          summary: 'Resend verification or reset OTP (60s cooldown)',
          responses: { 200: { description: 'OTP resent' }, 429: { description: 'Cooldown or hourly limit' } },
        },
      },
      '/auth/login': {
        post: {
          tags: ['Auth'],
          summary: 'Authenticate and receive Access + Refresh JWTs',
          responses: { 200: { description: 'Login successful' }, 401: { description: 'Invalid credentials' } },
        },
      },
      '/auth/refresh-token': {
        post: {
          tags: ['Auth'],
          summary: 'Rotate refresh token with reuse detection',
          responses: { 200: { description: 'New token pair' }, 401: { description: 'Reuse detected or invalid token' } },
        },
      },
      '/auth/logout': {
        post: {
          tags: ['Auth'],
          security: [{ BearerAuth: [] }],
          summary: 'Revoke refresh token(s)',
          responses: { 200: { description: 'Logged out' } },
        },
      },
      '/auth/forgot-password': {
        post: { tags: ['Auth'], summary: 'Request password reset OTP', responses: { 200: { description: 'Generic success' } } },
      },
      '/auth/verify-reset-otp': {
        post: { tags: ['Auth'], summary: 'Verify reset OTP and receive short-lived resetToken', responses: { 200: { description: 'Reset token issued' } } },
      },
      '/auth/reset-password': {
        post: { tags: ['Auth'], summary: 'Reset password and revoke all active sessions', responses: { 200: { description: 'Password reset' } } },
      },
      '/users/me': {
        get: { tags: ['Users'], security: [{ BearerAuth: [] }], summary: 'Get authenticated user profile and active plan', responses: { 200: { description: 'User profile' } } },
      },
      '/plans': {
        get: { tags: ['Plans'], summary: 'List active subscription plans', responses: { 200: { description: 'Plan catalog' } } },
      },
      '/plans/{planId}': {
        get: { tags: ['Plans'], summary: 'Get plan by ID', parameters: [{ name: 'planId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }], responses: { 200: { description: 'Plan details' } } },
      },
      '/subscriptions/current': {
        get: { tags: ['Subscriptions'], security: [{ BearerAuth: [] }], summary: 'Get current effective, suspended, and scheduled subscriptions', responses: { 200: { description: 'Subscription snapshot' } } },
      },
      '/subscriptions/history': {
        get: { tags: ['Subscriptions'], security: [{ BearerAuth: [] }], summary: 'Get paginated subscription lifecycle history', responses: { 200: { description: 'History list' } } },
      },
      '/subscriptions/upgrade': {
        post: {
          tags: ['Subscriptions'],
          security: [{ BearerAuth: [] }],
          summary: 'Initiate upgrade (e.g., Pro -> Pro Plus) preserving remaining Pro validity',
          parameters: [{ name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string' } }],
          responses: { 201: { description: 'Razorpay checkout initiated' } },
        },
      },
      '/subscriptions/downgrade': {
        post: {
          tags: ['Subscriptions'],
          security: [{ BearerAuth: [] }],
          summary: 'Schedule downgrade at end of current billing period',
          parameters: [{ name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string' } }],
          responses: { 200: { description: 'Downgrade scheduled' } },
        },
      },
      '/payments/create-subscription': {
        post: {
          tags: ['Payments'],
          security: [{ BearerAuth: [] }],
          summary: 'Initiate paid subscription from Free plan',
          parameters: [{ name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string' } }],
          responses: { 201: { description: 'Razorpay subscription created' } },
        },
      },
      '/payments/verify': {
        post: {
          tags: ['Payments'],
          security: [{ BearerAuth: [] }],
          summary: 'Verify Razorpay payment signature and confirm capture via Razorpay API',
          responses: { 200: { description: 'Verified and activated' } },
        },
      },
      '/payments/history': {
        get: { tags: ['Payments'], security: [{ BearerAuth: [] }], summary: 'Get paginated payment & transaction history', responses: { 200: { description: 'Payment history' } } },
      },
      '/payments/{paymentId}': {
        get: { tags: ['Payments'], security: [{ BearerAuth: [] }], summary: 'Get single payment details', parameters: [{ name: 'paymentId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }], responses: { 200: { description: 'Payment details' } } },
      },
      '/webhooks/razorpay': {
        post: {
          tags: ['Webhooks'],
          summary: 'Razorpay signed webhook ingestion (raw-body HMAC + two-layer idempotency)',
          responses: { 200: { description: 'Processed or deduplicated' }, 400: { description: 'Invalid signature' } },
        },
      },
    },
  },
  apis: [],
};

const swaggerSpec = swaggerJsdoc(options);

module.exports = swaggerSpec;

const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const pinoHttp = require('pino-http');
const swaggerUi = require('swagger-ui-express');

const env = require('./config/env');
const logger = require('./config/logger');
const { prisma } = require('./config/database');
const swaggerSpec = require('./config/swagger');

const correlationMiddleware = require('./middleware/correlation.middleware');
const { rawBodyMiddleware, parseRawJsonBody } = require('./middleware/rawBody.middleware');
const { generalApiLimiter } = require('./middleware/rateLimit.middleware');
const errorHandler = require('./middleware/errorHandler.middleware');
const { NotFoundError } = require('./utils/errors');

const authRoutes = require('./modules/auth/auth.routes');
const userRoutes = require('./modules/users/user.routes');
const planRoutes = require('./modules/plans/plan.routes');
const subscriptionRoutes = require('./modules/subscriptions/subscription.routes');
const paymentRoutes = require('./modules/payments/payment.routes');
const webhookRoutes = require('./modules/webhooks/webhook.routes');

const app = express();

app.set('trust proxy', 1);
app.use(helmet());
app.use(cors({ origin: env.corsOriginsList, credentials: true }));
app.use(correlationMiddleware);

if (env.NODE_ENV !== 'test') {
  app.use(
    pinoHttp({
      logger,
      genReqId: (req) => req.correlationId,
    })
  );
}

// Mount Razorpay webhook route with raw Buffer capture BEFORE express.json()
app.use('/api/v1/webhooks', rawBodyMiddleware, parseRawJsonBody, webhookRoutes);

app.use(express.json({ limit: '100kb' }));

// Operational Health Endpoints
app.get('/health', (_req, res) => {
  res.status(200).json({
    status: 'ok',
    service: env.APP_NAME,
    uptimeSeconds: Math.floor(process.uptime()),
    timestamp: new Date().toISOString(),
  });
});

app.get('/ready', async (_req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.status(200).json({ status: 'ready', database: 'connected' });
  } catch (_err) {
    res.status(503).json({ status: 'unavailable', database: 'disconnected' });
  }
});

// Swagger / OpenAPI Documentation
app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(swaggerSpec));

// Versioned REST API v1
app.use('/api/v1', generalApiLimiter);
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/users', userRoutes);
app.use('/api/v1/plans', planRoutes);
app.use('/api/v1/subscriptions', subscriptionRoutes);
app.use('/api/v1/payments', paymentRoutes);

// 404 Handler
app.use((_req, _res, next) => {
  next(new NotFoundError('Endpoint not found.', 'ROUTE_NOT_FOUND'));
});

// Centralized Error Handler
app.use(errorHandler);

module.exports = app;

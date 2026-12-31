const rateLimit = require('express-rate-limit');
const env = require('../config/env');

function createRateLimiter({ windowMs, max, code = 'RATE_LIMIT_EXCEEDED', message = 'Too many requests. Please try again later.' }) {
  return rateLimit({
    windowMs,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    skip: () => env.NODE_ENV === 'test',
    handler: (_req, res) => {
      res.status(429).json({
        success: false,
        error: { code, message, details: [] },
        meta: {
          correlationId: res.locals.correlationId || null,
          timestamp: new Date().toISOString(),
        },
      });
    },
  });
}

const authLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: 'Too many authentication attempts. Please try again later.',
});

const otpLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 5,
  message: 'Too many OTP requests. Please try again later.',
});

const paymentInitLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 10,
  message: 'Too many payment initiation requests. Please try again later.',
});

const generalApiLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 100,
});

module.exports = {
  authLimiter,
  otpLimiter,
  paymentInitLimiter,
  generalApiLimiter,
};

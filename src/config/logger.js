const pino = require('pino');
const env = require('./env');

const logger = pino({
  level: env.LOG_LEVEL,
  base: { service: env.APP_NAME, env: env.NODE_ENV },
  timestamp: pino.stdTimeFunctions.isoTime,
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers["x-razorpay-signature"]',
      '*.password',
      '*.newPassword',
      '*.passwordHash',
      '*.otp',
      '*.otpHash',
      '*.refreshToken',
      '*.accessToken',
      '*.resetToken',
      '*.razorpay_signature',
      '*.razorpaySignature',
    ],
    censor: '[REDACTED]',
  },
});

module.exports = logger;

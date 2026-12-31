const express = require('express');

/**
 * Captures raw Buffer into req.rawBody and parses JSON into req.body
 * specifically for webhook HMAC signature verification.
 */
const rawBodyMiddleware = express.raw({
  type: 'application/json',
  limit: '1mb',
  verify: (req, _res, buf) => {
    req.rawBody = buf;
  },
});

function parseRawJsonBody(req, res, next) {
  if (Buffer.isBuffer(req.body)) {
    req.rawBody = req.body;
    try {
      req.body = req.body.length > 0 ? JSON.parse(req.body.toString('utf8')) : {};
    } catch (_err) {
      return res.status(400).json({
        success: false,
        error: {
          code: 'INVALID_JSON',
          message: 'Malformed JSON webhook payload.',
          details: [],
        },
        meta: {
          correlationId: res.locals.correlationId || null,
          timestamp: new Date().toISOString(),
        },
      });
    }
  }
  return next();
}

module.exports = { rawBodyMiddleware, parseRawJsonBody };

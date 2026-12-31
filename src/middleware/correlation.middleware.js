const crypto = require('crypto');

function correlationMiddleware(req, res, next) {
  const incoming = req.headers['x-correlation-id'];
  const correlationId = typeof incoming === 'string' && incoming.trim().length > 0
    ? incoming.trim().slice(0, 64)
    : crypto.randomUUID();

  req.correlationId = correlationId;
  res.locals.correlationId = correlationId;
  res.setHeader('X-Correlation-Id', correlationId);
  next();
}

module.exports = correlationMiddleware;

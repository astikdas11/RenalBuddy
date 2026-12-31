const { prisma } = require('../config/database');
const { sha256Hex } = require('../utils/crypto');
const { BadRequestError, ConflictError } = require('../utils/errors');

const IDEMPOTENCY_TTL_HOURS = 24;

/**
 * Enforces Idempotency-Key header on mutating payment & subscription endpoints.
 * Returns cached response if key + requestHash match; rejects with 409 if key reused with different payload.
 */
function idempotencyMiddleware(req, res, next) {
  const key = req.headers['idempotency-key'];
  if (!key || typeof key !== 'string' || key.trim().length === 0 || key.trim().length > 128) {
    return next(new BadRequestError('Idempotency-Key header is required.', 'MISSING_IDEMPOTENCY_KEY'));
  }

  const normalizedKey = `${req.user.id}:${req.originalUrl}:${key.trim()}`;
  const requestHash = sha256Hex(JSON.stringify(req.body || {}));

  prisma.idempotencyKey
    .findUnique({ where: { key: normalizedKey } })
    .then((existing) => {
      if (existing && existing.expiresAt > new Date()) {
        if (existing.requestHash !== requestHash) {
          return next(
            new ConflictError(
              'Idempotency-Key was already used with a different request payload.',
              'IDEMPOTENCY_KEY_MISMATCH'
            )
          );
        }
        return res.status(existing.responseStatus).json(existing.responseBody);
      }

      const originalJson = res.json.bind(res);
      res.json = (body) => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          const expiresAt = new Date(Date.now() + IDEMPOTENCY_TTL_HOURS * 60 * 60 * 1000);
          prisma.idempotencyKey
            .upsert({
              where: { key: normalizedKey },
              update: {
                requestHash,
                responseStatus: res.statusCode,
                responseBody: body,
                expiresAt,
              },
              create: {
                key: normalizedKey,
                userId: req.user.id,
                endpoint: req.originalUrl.slice(0, 128),
                requestHash,
                responseStatus: res.statusCode,
                responseBody: body,
                expiresAt,
              },
            })
            .catch(() => {
              // Non-fatal if persistence race occurs after response is sent
            });
        }
        return originalJson(body);
      };

      return next();
    })
    .catch(next);
}

module.exports = idempotencyMiddleware;

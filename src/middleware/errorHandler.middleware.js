const { ZodError } = require('zod');
const logger = require('../config/logger');
const { AppError } = require('../utils/errors');
const { sendError } = require('../utils/response');

function errorHandler(err, req, res, _next) {
  const correlationId = res.locals.correlationId || req.correlationId || null;

  if (err instanceof AppError) {
    if (err.statusCode >= 500) {
      logger.error({ err, correlationId, path: req.originalUrl }, err.message);
    } else {
      logger.warn({ correlationId, code: err.code, statusCode: err.statusCode, path: req.originalUrl }, err.message);
    }
    return sendError(res, {
      statusCode: err.statusCode,
      code: err.code,
      message: err.message,
      details: err.details || [],
    });
  }

  if (err instanceof ZodError) {
    const details = err.issues.map((issue) => ({
      field: issue.path.join('.'),
      message: issue.message,
    }));
    return sendError(res, {
      statusCode: 400,
      code: 'VALIDATION_ERROR',
      message: 'Request validation failed.',
      details,
    });
  }

  if (err && err.code === 'P2002') {
    return sendError(res, {
      statusCode: 409,
      code: 'DUPLICATE_RESOURCE',
      message: 'A conflicting record already exists.',
    });
  }

  if (err && err.code === 'P2025') {
    return sendError(res, {
      statusCode: 404,
      code: 'RESOURCE_NOT_FOUND',
      message: 'Requested resource was not found.',
    });
  }

  if (err && err.name === 'TokenExpiredError') {
    return sendError(res, {
      statusCode: 401,
      code: 'TOKEN_EXPIRED',
      message: 'Access token has expired.',
    });
  }

  if (err && err.name === 'JsonWebTokenError') {
    return sendError(res, {
      statusCode: 401,
      code: 'INVALID_TOKEN',
      message: 'Invalid authentication token.',
    });
  }

  if (err && err.type === 'entity.parse.failed') {
    return sendError(res, {
      statusCode: 400,
      code: 'INVALID_JSON',
      message: 'Malformed JSON request body.',
    });
  }

  logger.error({ err, correlationId, path: req.originalUrl }, 'Unhandled server error');
  return sendError(res, {
    statusCode: 500,
    code: 'INTERNAL_SERVER_ERROR',
    message: 'An unexpected error occurred.',
  });
}

module.exports = errorHandler;

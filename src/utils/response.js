function sendSuccess(res, { statusCode = 200, message = 'Success', data = null } = {}) {
  const correlationId = res.locals.correlationId || null;
  return res.status(statusCode).json({
    success: true,
    message,
    data,
    meta: {
      correlationId,
      timestamp: new Date().toISOString(),
    },
  });
}

function sendError(res, { statusCode = 500, code = 'INTERNAL_SERVER_ERROR', message = 'An unexpected error occurred.', details = [] } = {}) {
  const correlationId = res.locals.correlationId || null;
  return res.status(statusCode).json({
    success: false,
    error: {
      code,
      message,
      details,
    },
    meta: {
      correlationId,
      timestamp: new Date().toISOString(),
    },
  });
}

module.exports = { sendSuccess, sendError };

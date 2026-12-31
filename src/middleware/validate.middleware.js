const { BadRequestError } = require('../utils/errors');

/**
 * Validates req.body, req.query, and/or req.params against Zod schemas.
 * @param {{ body?: import('zod').ZodTypeAny, query?: import('zod').ZodTypeAny, params?: import('zod').ZodTypeAny }} schemas
 */
function validate(schemas) {
  return (req, _res, next) => {
    try {
      if (schemas.params) {
        req.params = schemas.params.parse(req.params);
      }
      if (schemas.query) {
        req.query = schemas.query.parse(req.query);
      }
      if (schemas.body) {
        req.body = schemas.body.parse(req.body);
      }
      return next();
    } catch (err) {
      if (err && err.name === 'ZodError') {
        const details = err.issues.map((issue) => ({
          field: issue.path.join('.'),
          message: issue.message,
        }));
        return next(new BadRequestError('Request validation failed.', 'VALIDATION_ERROR', details));
      }
      return next(err);
    }
  };
}

module.exports = validate;

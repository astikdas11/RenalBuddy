const express = require('express');
const paymentController = require('./payment.controller');
const validate = require('../../middleware/validate.middleware');
const { authenticateJwt } = require('../../middleware/auth.middleware');
const idempotencyMiddleware = require('../../middleware/idempotency.middleware');
const { paymentInitLimiter } = require('../../middleware/rateLimit.middleware');
const {
  createSubscriptionSchema,
  verifyPaymentSchema,
  paymentHistorySchema,
  getPaymentSchema,
} = require('./payment.validator');

const router = express.Router();

router.use(authenticateJwt);

router.post(
  '/create-subscription',
  paymentInitLimiter,
  idempotencyMiddleware,
  validate(createSubscriptionSchema),
  paymentController.createSubscription
);
router.post('/verify', validate(verifyPaymentSchema), paymentController.verifyPayment);
router.get('/history', validate(paymentHistorySchema), paymentController.getPaymentHistory);
router.get('/:paymentId', validate(getPaymentSchema), paymentController.getPaymentById);

module.exports = router;

const express = require('express');
const subController = require('./subscription.controller');
const validate = require('../../middleware/validate.middleware');
const { authenticateJwt } = require('../../middleware/auth.middleware');
const idempotencyMiddleware = require('../../middleware/idempotency.middleware');
const { paymentInitLimiter } = require('../../middleware/rateLimit.middleware');
const {
  upgradeSubscriptionSchema,
  downgradeSubscriptionSchema,
  historyQuerySchema,
} = require('./subscription.validator');

const router = express.Router();

router.use(authenticateJwt);

router.get('/current', subController.getCurrentSubscription);
router.get('/history', validate(historyQuerySchema), subController.getSubscriptionHistory);
router.post(
  '/upgrade',
  paymentInitLimiter,
  idempotencyMiddleware,
  validate(upgradeSubscriptionSchema),
  subController.upgradeSubscription
);
router.post(
  '/downgrade',
  idempotencyMiddleware,
  validate(downgradeSubscriptionSchema),
  subController.downgradeSubscription
);

module.exports = router;

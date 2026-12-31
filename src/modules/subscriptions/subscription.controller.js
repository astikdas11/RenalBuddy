const lifecycleService = require('./subscription.lifecycle.service');
const subRepo = require('./subscription.repository');
const { sendSuccess } = require('../../utils/response');

async function getCurrentSubscription(req, res, next) {
  try {
    const data = await lifecycleService.getCurrentSubscriptionSnapshot(req.user.id);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Current subscription retrieved successfully.',
      data,
    });
  } catch (err) {
    return next(err);
  }
}

async function getSubscriptionHistory(req, res, next) {
  try {
    const data = await subRepo.getSubscriptionHistory(req.user.id, req.query);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Subscription history retrieved successfully.',
      data,
    });
  } catch (err) {
    return next(err);
  }
}

async function upgradeSubscription(req, res, next) {
  try {
    const data = await lifecycleService.initiateUpgrade({
      userId: req.user.id,
      ...req.body,
    });
    return sendSuccess(res, {
      statusCode: 201,
      message: 'Upgrade subscription initiated. Complete payment authorization to activate.',
      data,
    });
  } catch (err) {
    return next(err);
  }
}

async function downgradeSubscription(req, res, next) {
  try {
    const data = await lifecycleService.scheduleDowngrade({
      userId: req.user.id,
      ...req.body,
    });
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Downgrade scheduled for the end of your current billing period.',
      data,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  getCurrentSubscription,
  getSubscriptionHistory,
  upgradeSubscription,
  downgradeSubscription,
};

const paymentService = require('./payment.service');
const { sendSuccess } = require('../../utils/response');

async function createSubscription(req, res, next) {
  try {
    const data = await paymentService.createSubscription({
      userId: req.user.id,
      planId: req.body.planId,
    });
    return sendSuccess(res, {
      statusCode: 201,
      message: 'Subscription initiated. Complete payment authorization to activate.',
      data,
    });
  } catch (err) {
    return next(err);
  }
}

async function verifyPayment(req, res, next) {
  try {
    const data = await paymentService.verifyPayment({
      userId: req.user.id,
      ...req.body,
      ipAddress: req.ip,
      correlationId: req.correlationId,
    });
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Payment verified and subscription activated.',
      data,
    });
  } catch (err) {
    return next(err);
  }
}

async function getPaymentHistory(req, res, next) {
  try {
    const data = await paymentService.getPaymentHistory(req.user.id, req.query);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Payment history retrieved successfully.',
      data,
    });
  } catch (err) {
    return next(err);
  }
}

async function getPaymentById(req, res, next) {
  try {
    const data = await paymentService.getPaymentById(req.user.id, req.params.paymentId);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Payment retrieved successfully.',
      data,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  createSubscription,
  verifyPayment,
  getPaymentHistory,
  getPaymentById,
};

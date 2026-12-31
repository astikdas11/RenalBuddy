const webhookService = require('./webhook.service');
const { sendSuccess } = require('../../utils/response');

async function handleRazorpayWebhook(req, res, next) {
  try {
    const signature = req.headers['x-razorpay-signature'];
    const eventId = req.headers['x-razorpay-event-id'];

    const data = await webhookService.processRazorpayWebhook({
      rawBody: req.rawBody,
      signature,
      eventId,
      payload: req.body,
      correlationId: req.correlationId,
    });

    return sendSuccess(res, {
      statusCode: 200,
      message: 'Webhook processed.',
      data,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = { handleRazorpayWebhook };

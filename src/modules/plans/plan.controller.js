const planService = require('./plan.service');
const { sendSuccess } = require('../../utils/response');

async function listPlans(req, res, next) {
  try {
    const data = await planService.listPlans(req.query);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Plans retrieved successfully.',
      data,
    });
  } catch (err) {
    return next(err);
  }
}

async function getPlanById(req, res, next) {
  try {
    const data = await planService.getPlanById(req.params.planId);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Plan retrieved successfully.',
      data,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = { listPlans, getPlanById };

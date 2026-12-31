const userService = require('./user.service');
const { sendSuccess } = require('../../utils/response');

async function getMe(req, res, next) {
  try {
    const data = await userService.getMyProfile(req.user.id);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'User profile retrieved successfully.',
      data,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = { getMe };

const authService = require('./auth.service');
const { sendSuccess } = require('../../utils/response');

async function register(req, res, next) {
  try {
    const data = await authService.register({
      ...req.body,
      correlationId: req.correlationId,
    });
    return sendSuccess(res, {
      statusCode: 201,
      message: 'Registration successful. Please verify your email with the OTP sent.',
      data,
    });
  } catch (err) {
    return next(err);
  }
}

async function verifyOtp(req, res, next) {
  try {
    const data = await authService.verifyOtp({
      ...req.body,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'] || null,
      correlationId: req.correlationId,
    });
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Email verified and Free plan activated.',
      data,
    });
  } catch (err) {
    return next(err);
  }
}

async function resendOtp(req, res, next) {
  try {
    const data = await authService.resendOtp(req.body);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'A new OTP has been sent.',
      data,
    });
  } catch (err) {
    return next(err);
  }
}

async function login(req, res, next) {
  try {
    const data = await authService.login({
      ...req.body,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'] || null,
      correlationId: req.correlationId,
    });
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Login successful.',
      data,
    });
  } catch (err) {
    return next(err);
  }
}

async function refreshToken(req, res, next) {
  try {
    const data = await authService.refreshToken({
      ...req.body,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'] || null,
      correlationId: req.correlationId,
    });
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Tokens refreshed successfully.',
      data,
    });
  } catch (err) {
    return next(err);
  }
}

async function logout(req, res, next) {
  try {
    await authService.logout({
      userId: req.user.id,
      ...req.body,
    });
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Logged out successfully.',
      data: null,
    });
  } catch (err) {
    return next(err);
  }
}

async function forgotPassword(req, res, next) {
  try {
    await authService.forgotPassword(req.body);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'If an account exists for that email, a password reset OTP has been sent.',
      data: null,
    });
  } catch (err) {
    return next(err);
  }
}

async function verifyResetOtp(req, res, next) {
  try {
    const data = await authService.verifyResetOtp(req.body);
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Reset OTP verified.',
      data,
    });
  } catch (err) {
    return next(err);
  }
}

async function resetPassword(req, res, next) {
  try {
    await authService.resetPassword({
      ...req.body,
      ipAddress: req.ip,
      correlationId: req.correlationId,
    });
    return sendSuccess(res, {
      statusCode: 200,
      message: 'Password reset successful. Please log in with your new password.',
      data: null,
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  register,
  verifyOtp,
  resendOtp,
  login,
  refreshToken,
  logout,
  forgotPassword,
  verifyResetOtp,
  resetPassword,
};

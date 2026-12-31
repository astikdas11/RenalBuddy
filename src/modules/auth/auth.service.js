const crypto = require('crypto');
const bcrypt = require('bcrypt');
const jwt = require('jsonwebtoken');
const env = require('../../config/env');
const { prisma } = require('../../config/database');
const { sendOtpEmail } = require('../../config/mailer');
const { sha256Hex } = require('../../utils/crypto');
const {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
} = require('../../utils/errors');
const otpService = require('./otp.service');

const BCRYPT_COST = 12;
// Pre-computed dummy bcrypt hash for constant-time login comparison on unknown emails
const DUMMY_BCRYPT_HASH = '$2b$12$C6UzMDM.H6dfI/f/IKcEeO6vW1B9Q0Z0Z0Z0Z0Z0Z0Z0Z0Z0Z0Z0.';

function parseDurationMs(durationStr) {
  const match = /^(\d+)([smhd])$/.exec(String(durationStr).trim());
  if (!match) return 7 * 24 * 60 * 60 * 1000;
  const val = Number(match[1]);
  const unit = match[2];
  const multipliers = { s: 1000, m: 60000, h: 3600000, d: 86400000 };
  return val * multipliers[unit];
}

function signAccessToken(user) {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      role: user.role,
      jti: crypto.randomUUID(),
      type: 'access',
    },
    env.JWT_ACCESS_SECRET,
    { expiresIn: env.JWT_ACCESS_EXPIRES_IN }
  );
}

async function createTokenPair({ user, tx = prisma, tokenFamilyId = crypto.randomUUID(), ipAddress = null, userAgent = null }) {
  const accessToken = signAccessToken(user);
  const rawRefreshToken = jwt.sign(
    {
      sub: user.id,
      jti: crypto.randomUUID(),
      family: tokenFamilyId,
      type: 'refresh',
    },
    env.JWT_REFRESH_SECRET,
    { expiresIn: env.JWT_REFRESH_EXPIRES_IN }
  );

  const tokenHash = sha256Hex(rawRefreshToken);
  const expiresAt = new Date(Date.now() + parseDurationMs(env.JWT_REFRESH_EXPIRES_IN));

  const savedRefreshToken = await tx.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash,
      tokenFamilyId,
      expiresAt,
      ipAddress,
      userAgent,
    },
  });

  return {
    accessToken,
    refreshToken: rawRefreshToken,
    expiresIn: Math.floor(parseDurationMs(env.JWT_ACCESS_EXPIRES_IN) / 1000),
    savedRefreshTokenId: savedRefreshToken.id,
  };
}

async function register({ name, email, password, correlationId }) {
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    if (existing.isEmailVerified) {
      throw new ConflictError('An account with this email is already registered.', 'EMAIL_ALREADY_REGISTERED');
    }
    throw new ConflictError(
      'Account exists but email is not verified. Please call /api/v1/auth/resend-otp.',
      'ACCOUNT_UNVERIFIED'
    );
  }

  const passwordHash = await bcrypt.hash(password, BCRYPT_COST);

  const { user, otp } = await prisma.$transaction(async (tx) => {
    const createdUser = await tx.user.create({
      data: {
        name,
        email,
        passwordHash,
        status: 'PENDING_VERIFICATION',
        isEmailVerified: false,
      },
    });

    const issued = await otpService.issueOtp({
      userId: createdUser.id,
      purpose: 'EMAIL_VERIFICATION',
      tx,
      enforceLimits: false,
    });

    await tx.auditLog.create({
      data: {
        userId: createdUser.id,
        actorType: 'USER',
        action: 'USER_REGISTERED',
        resourceType: 'USER',
        resourceId: createdUser.id,
        correlationId,
      },
    });

    return { user: createdUser, otp: issued.otp };
  });

  try {
    await sendOtpEmail({
      to: user.email,
      name: user.name,
      otp,
      purpose: 'EMAIL_VERIFICATION',
      expiryMinutes: env.OTP_EXPIRY_MINUTES,
    });
  } catch (err) {
    // Roll back unverified registration if initial SMTP delivery fails
    await prisma.user.delete({ where: { id: user.id } }).catch(() => {});
    throw err;
  }

  return {
    userId: user.id,
    email: user.email,
    otpExpiresInSeconds: env.OTP_EXPIRY_MINUTES * 60,
  };
}

async function verifyOtp({ email, otp, ipAddress, userAgent, correlationId }) {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    throw new NotFoundError('User not found.', 'USER_NOT_FOUND');
  }
  if (user.isEmailVerified) {
    throw new BadRequestError('Email is already verified.', 'ALREADY_VERIFIED');
  }

  const otpRecord = await otpService.validateOtp({
    userId: user.id,
    purpose: 'EMAIL_VERIFICATION',
    otp,
  });

  const freePlan = await prisma.plan.findUnique({ where: { sku: 'FREE_LIFETIME' } });
  if (!freePlan) {
    throw new Error('FREE_LIFETIME plan is not seeded in the database.');
  }

  const now = new Date();
  const result = await prisma.$transaction(async (tx) => {
    await tx.otpVerification.update({
      where: { id: otpRecord.id },
      data: { verifiedAt: now, consumedAt: now },
    });

    const updatedUser = await tx.user.update({
      where: { id: user.id },
      data: {
        isEmailVerified: true,
        emailVerifiedAt: now,
        status: 'ACTIVE',
      },
    });

    const freeSub = await tx.subscription.create({
      data: {
        userId: user.id,
        planId: freePlan.id,
        status: 'ACTIVE',
        source: 'SYSTEM_DEFAULT',
        autoRenew: false,
        currentPeriodStart: now,
        currentPeriodEnd: null,
      },
    });

    await tx.subscriptionHistory.create({
      data: {
        userId: user.id,
        subscriptionId: freeSub.id,
        eventType: 'ASSIGNED_FREE_DEFAULT',
        fromStatus: null,
        toStatus: 'ACTIVE',
        toPlanId: freePlan.id,
        reason: 'INITIAL_FREE_ASSIGNMENT',
      },
    });

    const tokens = await createTokenPair({
      user: updatedUser,
      tx,
      ipAddress,
      userAgent,
    });

    await tx.auditLog.create({
      data: {
        userId: user.id,
        actorType: 'USER',
        action: 'EMAIL_VERIFIED',
        resourceType: 'USER',
        resourceId: user.id,
        ipAddress,
        correlationId,
      },
    });

    return { updatedUser, freeSub, tokens };
  });

  return {
    user: {
      id: result.updatedUser.id,
      name: result.updatedUser.name,
      email: result.updatedUser.email,
      isEmailVerified: result.updatedUser.isEmailVerified,
    },
    subscription: {
      id: result.freeSub.id,
      planCode: freePlan.code,
      sku: freePlan.sku,
      status: result.freeSub.status,
      currentPeriodEnd: result.freeSub.currentPeriodEnd,
    },
    tokens: {
      accessToken: result.tokens.accessToken,
      refreshToken: result.tokens.refreshToken,
      expiresIn: result.tokens.expiresIn,
    },
  };
}

async function resendOtp({ email, purpose }) {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    throw new NotFoundError('User not found.', 'USER_NOT_FOUND');
  }

  if (purpose === 'EMAIL_VERIFICATION' && user.isEmailVerified) {
    throw new BadRequestError('Email is already verified.', 'ALREADY_VERIFIED');
  }

  const { otp } = await otpService.issueOtp({
    userId: user.id,
    purpose,
    enforceLimits: true,
  });

  await sendOtpEmail({
    to: user.email,
    name: user.name,
    otp,
    purpose,
    expiryMinutes: env.OTP_EXPIRY_MINUTES,
  });

  return { otpExpiresInSeconds: env.OTP_EXPIRY_MINUTES * 60 };
}

async function login({ email, password, ipAddress, userAgent, correlationId }) {
  const user = await prisma.user.findUnique({ where: { email } });
  const hashToCheck = user ? user.passwordHash : DUMMY_BCRYPT_HASH;
  const passwordValid = await bcrypt.compare(password, hashToCheck);

  if (!user || !passwordValid) {
    throw new UnauthorizedError('Invalid email or password.', 'INVALID_CREDENTIALS');
  }

  if (!user.isEmailVerified) {
    throw new ForbiddenError('Please verify your email before logging in.', 'EMAIL_NOT_VERIFIED');
  }

  if (user.status !== 'ACTIVE') {
    throw new ForbiddenError('Your account is suspended.', 'ACCOUNT_SUSPENDED');
  }

  const tokens = await prisma.$transaction(async (tx) => {
    const pair = await createTokenPair({ user, tx, ipAddress, userAgent });
    await tx.auditLog.create({
      data: {
        userId: user.id,
        actorType: 'USER',
        action: 'USER_LOGIN',
        resourceType: 'USER',
        resourceId: user.id,
        ipAddress,
        correlationId,
      },
    });
    return pair;
  });

  return {
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
      isEmailVerified: user.isEmailVerified,
    },
    tokens: {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      expiresIn: tokens.expiresIn,
    },
  };
}

async function refreshToken({ refreshToken: rawToken, ipAddress, userAgent, correlationId }) {
  let payload;
  try {
    payload = jwt.verify(rawToken, env.JWT_REFRESH_SECRET);
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      throw new UnauthorizedError('Refresh token has expired.', 'TOKEN_EXPIRED');
    }
    throw new UnauthorizedError('Invalid refresh token.', 'INVALID_REFRESH_TOKEN');
  }

  if (payload.type !== 'refresh' || !payload.sub) {
    throw new UnauthorizedError('Invalid refresh token.', 'INVALID_REFRESH_TOKEN');
  }

  const tokenHash = sha256Hex(rawToken);
  const stored = await prisma.refreshToken.findUnique({
    where: { tokenHash },
    include: { user: true },
  });

  if (!stored) {
    throw new UnauthorizedError('Invalid refresh token.', 'INVALID_REFRESH_TOKEN');
  }

  const now = new Date();
  if (stored.revokedAt !== null) {
    // Reuse detected: revoke entire token family immediately
    await prisma.$transaction(async (tx) => {
      await tx.refreshToken.updateMany({
        where: { tokenFamilyId: stored.tokenFamilyId, revokedAt: null },
        data: { revokedAt: now, revokedReason: 'TOKEN_REUSE_DETECTED' },
      });
      await tx.auditLog.create({
        data: {
          userId: stored.userId,
          actorType: 'USER',
          action: 'SECURITY_TOKEN_REUSE_DETECTED',
          resourceType: 'REFRESH_TOKEN',
          resourceId: stored.id,
          ipAddress,
          correlationId,
          details: { tokenFamilyId: stored.tokenFamilyId },
        },
      });
    });
    throw new UnauthorizedError('Refresh token reuse detected. All sessions in family revoked.', 'TOKEN_REUSE_DETECTED');
  }

  if (stored.expiresAt <= now) {
    throw new UnauthorizedError('Refresh token has expired.', 'TOKEN_EXPIRED');
  }

  if (stored.user.status !== 'ACTIVE') {
    throw new ForbiddenError('Account is not active.', 'ACCOUNT_SUSPENDED');
  }

  const newPair = await prisma.$transaction(async (tx) => {
    const pair = await createTokenPair({
      user: stored.user,
      tx,
      tokenFamilyId: stored.tokenFamilyId,
      ipAddress,
      userAgent,
    });

    await tx.refreshToken.update({
      where: { id: stored.id },
      data: {
        revokedAt: now,
        revokedReason: 'ROTATED',
        replacedByTokenId: pair.savedRefreshTokenId,
      },
    });

    return pair;
  });

  return {
    accessToken: newPair.accessToken,
    refreshToken: newPair.refreshToken,
    expiresIn: newPair.expiresIn,
  };
}

async function logout({ userId, refreshToken: rawToken, logoutAll }) {
  const now = new Date();
  if (logoutAll) {
    await prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: now, revokedReason: 'LOGOUT_ALL' },
    });
    return;
  }

  if (rawToken) {
    const tokenHash = sha256Hex(rawToken);
    await prisma.refreshToken.updateMany({
      where: { userId, tokenHash, revokedAt: null },
      data: { revokedAt: now, revokedReason: 'LOGOUT' },
    });
  }
}

async function forgotPassword({ email }) {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || !user.isEmailVerified || user.status !== 'ACTIVE') {
    return;
  }

  const { otp } = await otpService.issueOtp({
    userId: user.id,
    purpose: 'PASSWORD_RESET',
    enforceLimits: true,
  });

  await sendOtpEmail({
    to: user.email,
    name: user.name,
    otp,
    purpose: 'PASSWORD_RESET',
    expiryMinutes: env.OTP_EXPIRY_MINUTES,
  });
}

async function verifyResetOtp({ email, otp }) {
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user || !user.isEmailVerified) {
    throw new BadRequestError('Invalid or expired OTP.', 'INVALID_OTP');
  }

  const otpRecord = await otpService.validateOtp({
    userId: user.id,
    purpose: 'PASSWORD_RESET',
    otp,
  });

  const now = new Date();
  await prisma.otpVerification.update({
    where: { id: otpRecord.id },
    data: { verifiedAt: now },
  });

  const resetToken = jwt.sign(
    {
      sub: user.id,
      otpId: otpRecord.id,
      type: 'password_reset',
    },
    env.JWT_RESET_SECRET,
    { expiresIn: env.JWT_RESET_EXPIRES_IN }
  );

  return {
    resetToken,
    expiresInSeconds: Math.floor(parseDurationMs(env.JWT_RESET_EXPIRES_IN) / 1000),
  };
}

async function resetPassword({ resetToken, newPassword, ipAddress, correlationId }) {
  let payload;
  try {
    payload = jwt.verify(resetToken, env.JWT_RESET_SECRET);
  } catch (_err) {
    throw new BadRequestError('Invalid or expired reset token.', 'INVALID_RESET_TOKEN');
  }

  if (payload.type !== 'password_reset' || !payload.sub || !payload.otpId) {
    throw new BadRequestError('Invalid reset token.', 'INVALID_RESET_TOKEN');
  }

  const otpRecord = await prisma.otpVerification.findUnique({ where: { id: payload.otpId } });
  const now = new Date();
  if (
    !otpRecord ||
    otpRecord.userId !== payload.sub ||
    otpRecord.purpose !== 'PASSWORD_RESET' ||
    !otpRecord.verifiedAt ||
    otpRecord.consumedAt !== null ||
    otpRecord.invalidatedAt !== null ||
    otpRecord.expiresAt <= now
  ) {
    throw new BadRequestError('Invalid or already used reset token.', 'INVALID_RESET_TOKEN');
  }

  const user = await prisma.user.findUnique({ where: { id: payload.sub } });
  if (!user) {
    throw new NotFoundError('User not found.', 'USER_NOT_FOUND');
  }

  const isSamePassword = await bcrypt.compare(newPassword, user.passwordHash);
  if (isSamePassword) {
    throw new BadRequestError('New password must be different from your current password.', 'VALIDATION_ERROR');
  }

  const newPasswordHash = await bcrypt.hash(newPassword, BCRYPT_COST);

  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id: user.id },
      data: {
        passwordHash: newPasswordHash,
        passwordChangedAt: now,
      },
    });

    await tx.otpVerification.update({
      where: { id: otpRecord.id },
      data: { consumedAt: now },
    });

    await tx.refreshToken.updateMany({
      where: { userId: user.id, revokedAt: null },
      data: { revokedAt: now, revokedReason: 'PASSWORD_RESET' },
    });

    await tx.auditLog.create({
      data: {
        userId: user.id,
        actorType: 'USER',
        action: 'PASSWORD_RESET_COMPLETED',
        resourceType: 'USER',
        resourceId: user.id,
        ipAddress,
        correlationId,
      },
    });
  });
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

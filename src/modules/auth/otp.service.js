const env = require('../../config/env');
const { prisma } = require('../../config/database');
const { generateSixDigitOtp, hmacSha256Hex, timingSafeEqualHex } = require('../../utils/crypto');
const { BadRequestError, TooManyRequestsError } = require('../../utils/errors');

/**
 * Generates and persists a hashed OTP for a user & purpose, enforcing cooldown and hourly caps.
 * @param {{ userId: string, purpose: 'EMAIL_VERIFICATION'|'PASSWORD_RESET'|'SENSITIVE_ACCOUNT_CHANGE', tx?: any, enforceLimits?: boolean }} params
 * @returns {Promise<{ otp: string, expiresAt: Date, otpRecordId: string }>}
 */
async function issueOtp({ userId, purpose, tx = prisma, enforceLimits = true }) {
  const now = new Date();

  if (enforceLimits) {
    const latest = await tx.otpVerification.findFirst({
      where: { userId, purpose },
      orderBy: { createdAt: 'desc' },
    });

    if (latest) {
      const elapsedSeconds = (now.getTime() - latest.createdAt.getTime()) / 1000;
      if (elapsedSeconds < env.OTP_RESEND_COOLDOWN_SECONDS) {
        throw new TooManyRequestsError(
          `Please wait ${Math.ceil(env.OTP_RESEND_COOLDOWN_SECONDS - elapsedSeconds)} seconds before requesting another OTP.`,
          'OTP_RESEND_COOLDOWN'
        );
      }
    }

    const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000);
    const hourlyCount = await tx.otpVerification.count({
      where: {
        userId,
        purpose,
        createdAt: { gte: oneHourAgo },
      },
    });

    if (hourlyCount >= 5) {
      throw new TooManyRequestsError(
        'Hourly OTP limit exceeded. Please try again later.',
        'OTP_HOURLY_LIMIT_EXCEEDED'
      );
    }
  }

  // Invalidate any prior unused OTPs for this user and purpose
  await tx.otpVerification.updateMany({
    where: {
      userId,
      purpose,
      consumedAt: null,
      invalidatedAt: null,
    },
    data: { invalidatedAt: now },
  });

  const otp = generateSixDigitOtp();
  const otpHash = hmacSha256Hex(otp, env.OTP_HASH_SECRET);
  const expiresAt = new Date(now.getTime() + env.OTP_EXPIRY_MINUTES * 60 * 1000);

  const record = await tx.otpVerification.create({
    data: {
      userId,
      purpose,
      otpHash,
      maxAttempts: env.OTP_MAX_ATTEMPTS,
      expiresAt,
    },
  });

  return { otp, expiresAt, otpRecordId: record.id };
}

/**
 * Validates an OTP against the latest active record for (userId, purpose).
 * Increments attemptCount atomically on mismatch and invalidates on maxAttempts.
 * @param {{ userId: string, purpose: 'EMAIL_VERIFICATION'|'PASSWORD_RESET'|'SENSITIVE_ACCOUNT_CHANGE', otp: string }} params
 */
async function validateOtp({ userId, purpose, otp }) {
  const now = new Date();
  const record = await prisma.otpVerification.findFirst({
    where: {
      userId,
      purpose,
      consumedAt: null,
      invalidatedAt: null,
    },
    orderBy: { createdAt: 'desc' },
  });

  if (!record) {
    throw new BadRequestError('Invalid or expired OTP.', 'INVALID_OTP');
  }

  if (record.expiresAt <= now) {
    await prisma.otpVerification.update({
      where: { id: record.id },
      data: { invalidatedAt: now },
    });
    throw new BadRequestError('OTP has expired. Please request a new one.', 'OTP_EXPIRED');
  }

  if (record.attemptCount >= record.maxAttempts) {
    throw new TooManyRequestsError(
      'Maximum OTP verification attempts exceeded. Please request a new OTP.',
      'OTP_MAX_ATTEMPTS_EXCEEDED'
    );
  }

  const candidateHash = hmacSha256Hex(otp, env.OTP_HASH_SECRET);
  const isMatch = timingSafeEqualHex(candidateHash, record.otpHash);

  if (!isMatch) {
    const updated = await prisma.otpVerification.update({
      where: { id: record.id },
      data: { attemptCount: { increment: 1 } },
    });

    if (updated.attemptCount >= updated.maxAttempts) {
      await prisma.otpVerification.update({
        where: { id: record.id },
        data: { invalidatedAt: new Date() },
      });
      throw new TooManyRequestsError(
        'Maximum OTP verification attempts exceeded. Please request a new OTP.',
        'OTP_MAX_ATTEMPTS_EXCEEDED'
      );
    }

    throw new BadRequestError('Invalid OTP.', 'INVALID_OTP');
  }

  return record;
}

module.exports = { issueOtp, validateOtp };

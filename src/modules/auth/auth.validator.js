const { z } = require('zod');

const emailSchema = z.string().trim().email('Invalid email address').transform((v) => v.toLowerCase());

const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(72, 'Password must not exceed 72 characters')
  .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
  .regex(/[a-z]/, 'Password must contain at least one lowercase letter')
  .regex(/[0-9]/, 'Password must contain at least one digit')
  .regex(/[^A-Za-z0-9]/, 'Password must contain at least one special character');

const otpSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, 'OTP must be a 6-digit numeric code');

const registerSchema = {
  body: z.object({
    name: z.string().trim().min(2, 'Name must be at least 2 characters').max(100, 'Name must not exceed 100 characters'),
    email: emailSchema,
    password: passwordSchema,
  }).strict(),
};

const verifyOtpSchema = {
  body: z.object({
    email: emailSchema,
    otp: otpSchema,
  }).strict(),
};

const resendOtpSchema = {
  body: z.object({
    email: emailSchema,
    purpose: z.enum(['EMAIL_VERIFICATION', 'PASSWORD_RESET', 'SENSITIVE_ACCOUNT_CHANGE']).default('EMAIL_VERIFICATION'),
  }).strict(),
};

const loginSchema = {
  body: z.object({
    email: emailSchema,
    password: z.string().min(1, 'Password is required').max(72),
  }).strict(),
};

const refreshTokenSchema = {
  body: z.object({
    refreshToken: z.string().min(1, 'refreshToken is required'),
  }).strict(),
};

const logoutSchema = {
  body: z.object({
    refreshToken: z.string().min(1).optional(),
    logoutAll: z.boolean().optional().default(false),
  }).strict(),
};

const forgotPasswordSchema = {
  body: z.object({
    email: emailSchema,
  }).strict(),
};

const verifyResetOtpSchema = {
  body: z.object({
    email: emailSchema,
    otp: otpSchema,
  }).strict(),
};

const resetPasswordSchema = {
  body: z.object({
    resetToken: z.string().min(1, 'resetToken is required'),
    newPassword: passwordSchema,
  }).strict(),
};

module.exports = {
  registerSchema,
  verifyOtpSchema,
  resendOtpSchema,
  loginSchema,
  refreshTokenSchema,
  logoutSchema,
  forgotPasswordSchema,
  verifyResetOtpSchema,
  resetPasswordSchema,
};

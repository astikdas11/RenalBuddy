const nodemailer = require('nodemailer');
const env = require('../config/env');
const logger = require('./logger');
const { ServiceUnavailableError } = require('../utils/errors');

let transporter = null;

function getTransporter() {
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      auth: {
        user: env.SMTP_USER,
        pass: env.SMTP_PASS,
      },
    });
  }
  return transporter;
}

/**
 * Sends an OTP email via SMTP. Never logs the OTP value.
 * @param {{ to: string, name: string, otp: string, purpose: string, expiryMinutes: number }} params
 */
async function sendOtpEmail({ to, name, otp, purpose, expiryMinutes }) {
  const subjectMap = {
    EMAIL_VERIFICATION: 'Verify your email address',
    PASSWORD_RESET: 'Password reset OTP',
    SENSITIVE_ACCOUNT_CHANGE: 'Security verification OTP',
  };
  const subject = subjectMap[purpose] || 'Verification OTP';

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 520px; margin: 0 auto;">
      <h2>${subject}</h2>
      <p>Hi ${name || 'there'},</p>
      <p>Your one-time verification code is:</p>
      <p style="font-size: 28px; font-weight: bold; letter-spacing: 4px; color: #111827;">${otp}</p>
      <p>This code expires in <strong>${expiryMinutes} minutes</strong>. Do not share it with anyone.</p>
    </div>
  `;

  try {
    await getTransporter().sendMail({
      from: env.EMAIL_FROM,
      to,
      subject,
      text: `Your verification code is ${otp}. It expires in ${expiryMinutes} minutes.`,
      html,
    });
  } catch (err) {
    logger.error({ module: 'mail', errMessage: err.message, purpose }, 'SMTP email delivery failed');
    throw new ServiceUnavailableError(
      'Unable to send verification email right now. Please try again.',
      'EMAIL_DELIVERY_FAILED'
    );
  }
}

module.exports = { sendOtpEmail };

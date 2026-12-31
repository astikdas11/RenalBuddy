const nodemailer = require('nodemailer');
const env = require('./env');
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

function parseEmailFrom(emailFrom) {
  const match = /^(.*?)<([^>]+)>$/.exec(emailFrom.trim());
  if (match) {
    return {
      name: match[1].replace(/^["']|["']$/g, '').trim() || 'Subscription Platform',
      email: match[2].trim(),
    };
  }
  return { name: 'Subscription Platform', email: emailFrom.trim() };
}

async function sendViaBrevo({ to, name, subject, text, html, purpose }) {
  const sender = parseEmailFrom(env.EMAIL_FROM);
  const response = await fetch('https://api.brevo.com/v3/smtp/email', {
    method: 'POST',
    headers: {
      'api-key': env.BREVO_API_KEY,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      sender,
      to: [{ email: to, name: name || to }],
      subject,
      textContent: text,
      htmlContent: html,
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    logger.error(
      { module: 'mail', provider: 'brevo', status: response.status, purpose, errText: errText.slice(0, 300) },
      'Brevo HTTPS email delivery failed'
    );
    throw new ServiceUnavailableError(
      'Unable to send verification email right now. Please try again.',
      'EMAIL_DELIVERY_FAILED'
    );
  }
}

/**
 * Sends an OTP email via Brevo HTTPS API (when BREVO_API_KEY is set) or SMTP fallback.
 * Never logs the OTP value.
 * @param {{ to: string, name: string, otp: string, purpose: string, expiryMinutes: number }} params
 */
async function sendOtpEmail({ to, name, otp, purpose, expiryMinutes }) {
  const subjectMap = {
    EMAIL_VERIFICATION: 'Verify your email address',
    PASSWORD_RESET: 'Password reset OTP',
    SENSITIVE_ACCOUNT_CHANGE: 'Security verification OTP',
  };
  const subject = subjectMap[purpose] || 'Verification OTP';
  const text = `Your verification code is ${otp}. It expires in ${expiryMinutes} minutes.`;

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
    if (env.BREVO_API_KEY) {
      await sendViaBrevo({ to, name, subject, text, html, purpose });
      return;
    }

    await getTransporter().sendMail({
      from: env.EMAIL_FROM,
      to,
      subject,
      text,
      html,
    });
  } catch (err) {
    if (err instanceof ServiceUnavailableError) {
      throw err;
    }
    logger.error({ module: 'mail', provider: 'smtp', errMessage: err.message, purpose }, 'SMTP email delivery failed');
    throw new ServiceUnavailableError(
      'Unable to send verification email right now. Please try again.',
      'EMAIL_DELIVERY_FAILED'
    );
  }
}

module.exports = { sendOtpEmail };

const crypto = require('crypto');

/**
 * Generates a cryptographically secure 6-digit numeric OTP string.
 * @returns {string}
 */
function generateSixDigitOtp() {
  return crypto.randomInt(100000, 1000000).toString();
}

/**
 * Computes HMAC-SHA256 hex digest.
 * @param {string|Buffer} payload
 * @param {string} secret
 * @returns {string}
 */
function hmacSha256Hex(payload, secret) {
  return crypto.createHmac('sha256', secret).update(payload).digest('hex');
}

/**
 * Computes SHA-256 hex digest.
 * @param {string|Buffer} payload
 * @returns {string}
 */
function sha256Hex(payload) {
  return crypto.createHash('sha256').update(payload).digest('hex');
}

/**
 * Constant-time hex string comparison.
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
function timingSafeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

module.exports = {
  generateSixDigitOtp,
  hmacSha256Hex,
  sha256Hex,
  timingSafeEqualHex,
};

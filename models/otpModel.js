const crypto = require('crypto');
const db = require('../config/db');
const { getMobileVariants } = require('../utils/phoneUtils');

const MAX_OTP_ATTEMPTS = 5;

const OtpModel = {
  async create(mobileNumber, otpCode, expiryMinutes = 5) {
    const variants = getMobileVariants(mobileNumber);
    if (variants.length) {
      const placeholders = variants.map(() => '?').join(', ');
      await db.query(
        `UPDATE otp_verifications SET is_used = TRUE WHERE mobile_number IN (${placeholders}) AND is_used = FALSE`,
        variants
      );
    }
    const expiresAt = new Date(Date.now() + Number(expiryMinutes) * 60000);
    const [result] = await db.query(
      `INSERT INTO otp_verifications (mobile_number, otp_code, expires_at)
       VALUES (?, ?, ?)`,
      [mobileNumber, otpCode, expiresAt]
    );
    return result.insertId;
  },

  async verify(mobileNumber, otpCode) {
    const variants = getMobileVariants(mobileNumber);
    if (!variants.length) return false;
    const placeholders = variants.map(() => '?').join(', ');
    const [rows] = await db.query(
      `SELECT * FROM otp_verifications
       WHERE mobile_number IN (${placeholders}) AND is_used = FALSE AND expires_at >= NOW()
       ORDER BY id DESC LIMIT 1`,
      variants
    );

    const record = rows[0];
    if (!record) return false;

    const providedBuf = Buffer.from(String(otpCode || '').trim());
    const expectedBuf = Buffer.from(String(record.otp_code));
    const matches =
      providedBuf.length === expectedBuf.length && crypto.timingSafeEqual(providedBuf, expectedBuf);

    if (!matches) {
      const nextAttempts = Number(record.failed_attempts || 0) + 1;
      const shouldLock = nextAttempts >= MAX_OTP_ATTEMPTS;
      await db.query(
        'UPDATE otp_verifications SET failed_attempts = ?, is_used = ? WHERE id = ?',
        [nextAttempts, shouldLock, record.id]
      );
      return false;
    }

    await db.query('UPDATE otp_verifications SET is_used = TRUE WHERE id = ?', [record.id]);
    return true;
  }
};

module.exports = OtpModel;

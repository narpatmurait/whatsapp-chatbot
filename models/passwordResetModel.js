const crypto = require('crypto');
const db = require('../config/db');

const MAX_RESET_ATTEMPTS = 5;

const PasswordResetModel = {
  async create({ user_id, email, reset_token, expiryMinutes = 15 }) {
    await db.query('UPDATE password_resets SET is_used = TRUE WHERE user_id = ? AND is_used = FALSE', [
      user_id
    ]);
    const expiresAt = new Date(Date.now() + Number(expiryMinutes) * 60000);
    const [result] = await db.query(
      `INSERT INTO password_resets (user_id, email, reset_token, expires_at)
       VALUES (?, ?, ?, ?)`,
      [user_id, email.toLowerCase(), reset_token, expiresAt]
    );
    return result.insertId;
  },

  async findValid(email, resetToken) {
    const [rows] = await db.query(
      `SELECT * FROM password_resets
       WHERE LOWER(email) = LOWER(?)
         AND is_used = FALSE
         AND expires_at > NOW()
       ORDER BY id DESC
       LIMIT 1`,
      [email]
    );

    const record = rows[0];
    if (!record) return null;

    const providedBuf = Buffer.from(String(resetToken || '').trim());
    const expectedBuf = Buffer.from(String(record.reset_token));
    const matches =
      providedBuf.length === expectedBuf.length && crypto.timingSafeEqual(providedBuf, expectedBuf);

    if (!matches) {
      const nextAttempts = Number(record.failed_attempts || 0) + 1;
      const shouldLock = nextAttempts >= MAX_RESET_ATTEMPTS;
      await db.query(
        'UPDATE password_resets SET failed_attempts = ?, is_used = ? WHERE id = ?',
        [nextAttempts, shouldLock, record.id]
      );
      return null;
    }

    return record;
  },

  async markUsed(id) {
    await db.query('UPDATE password_resets SET is_used = TRUE WHERE id = ?', [id]);
  }
};

module.exports = PasswordResetModel;

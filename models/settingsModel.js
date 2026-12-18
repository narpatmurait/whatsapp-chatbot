const db = require('../config/db');
const env = require('../config/env');

const DEFAULT_SETTINGS = {
  wa_mobile_verify: true,
  wa_require_otp: Boolean(env.auth.requireOtp),
  wa_active_only: true
};

function parseSettingValue(key, raw) {
  if (raw === undefined || raw === null) {
    return DEFAULT_SETTINGS[key] ?? null;
  }
  if (raw === 'true') return true;
  if (raw === 'false') return false;
  if (key.endsWith('_json')) {
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }
  return raw;
}

let cachedSettings = null;
let cachedAt = 0;
const SETTINGS_TTL_MS = 30000;

const SettingsModel = {
  async getAll() {
    if (cachedSettings && Date.now() - cachedAt < SETTINGS_TTL_MS) {
      return cachedSettings;
    }
    const [rows] = await db.query('SELECT setting_key, setting_value, updated_at FROM system_settings');
    const result = { ...DEFAULT_SETTINGS };
    for (const row of rows) {
      result[row.setting_key] = parseSettingValue(row.setting_key, row.setting_value);
    }
    cachedSettings = result;
    cachedAt = Date.now();
    return result;
  },

  async get(key) {
    const [rows] = await db.query(
      'SELECT setting_value FROM system_settings WHERE setting_key = ? LIMIT 1',
      [key]
    );
    if (!rows[0]) return DEFAULT_SETTINGS[key] ?? null;
    return parseSettingValue(key, rows[0].setting_value);
  },

  async upsertMany(entries = {}, userId = null) {
    for (const [key, val] of Object.entries(entries)) {
      if (val === undefined) continue;
      const serialized =
        typeof val === 'string' ? val : typeof val === 'boolean' ? String(val) : JSON.stringify(val);
      if (db.isPostgres) {
        await db.query(
          `INSERT INTO system_settings (setting_key, setting_value, updated_by)
           VALUES (?, ?, ?)
           ON CONFLICT (setting_key) DO UPDATE SET
             setting_value = EXCLUDED.setting_value,
             updated_by = EXCLUDED.updated_by,
             updated_at = NOW()`,
          [key, serialized, userId]
        );
      } else {
        await db.query(
          `INSERT INTO system_settings (setting_key, setting_value, updated_by)
           VALUES (?, ?, ?)
           ON DUPLICATE KEY UPDATE
             setting_value = VALUES(setting_value),
             updated_by = VALUES(updated_by)`,
          [key, serialized, userId]
        );
      }
    }
    cachedSettings = null;
    cachedAt = 0;
    return this.getAll();
  }
};

module.exports = SettingsModel;

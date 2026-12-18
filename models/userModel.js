const db = require('../config/db');

const UserModel = {
  async findByEmail(email) {
    const [rows] = await db.query('SELECT * FROM users WHERE LOWER(email) = LOWER(?) LIMIT 1', [
      email
    ]);
    return rows[0] || null;
  },

  async findById(id) {
    const [rows] = await db.query(
      'SELECT id, full_name, firm_name, email, role, status, last_login_at, created_at FROM users WHERE id = ?',
      [id]
    );
    return rows[0] || null;
  },

  async findByIdWithPassword(id) {
    const [rows] = await db.query('SELECT * FROM users WHERE id = ? LIMIT 1', [id]);
    return rows[0] || null;
  },

  async findAll() {
    const [rows] = await db.query(
      'SELECT id, full_name, firm_name, email, role, status, last_login_at, created_at FROM users ORDER BY created_at DESC'
    );
    return rows;
  },

  async countAdmins() {
    const [rows] = await db.query("SELECT COUNT(*) AS cnt FROM users WHERE role = 'Admin'");
    return Number(rows[0]?.cnt || 0);
  },

  async create({ full_name, firm_name, email, password_hash, role = 'Executive' }) {
    const [result] = await db.query(
      `INSERT INTO users (full_name, firm_name, email, password_hash, role, status)
       VALUES (?, ?, ?, ?, ?, 'Active')`,
      [full_name, firm_name || 'ABC Consultants', email.toLowerCase(), password_hash, role]
    );
    return this.findById(result.insertId);
  },

  async updateProfile(id, { full_name, firm_name }) {
    await db.query('UPDATE users SET full_name = ?, firm_name = ? WHERE id = ?', [
      full_name,
      firm_name,
      id
    ]);
    return this.findById(id);
  },

  async updatePassword(id, password_hash) {
    await db.query('UPDATE users SET password_hash = ? WHERE id = ?', [password_hash, id]);
    return this.findById(id);
  },

  async updateRoleAndStatus(id, { role, status }) {
    const existing = await this.findById(id);
    if (!existing) return null;
    await db.query('UPDATE users SET role = ?, status = ? WHERE id = ?', [
      role ?? existing.role,
      status ?? existing.status,
      id
    ]);
    return this.findById(id);
  },

  async touchLastLogin(id) {
    await db.query('UPDATE users SET last_login_at = NOW() WHERE id = ?', [id]);
  }
};

module.exports = UserModel;

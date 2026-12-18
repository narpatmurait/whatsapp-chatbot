const db = require('../config/db');

const NotificationModel = {
  async create(data) {
    const [result] = await db.query(
      `INSERT INTO notifications (recipient_type, customer_id, event_type, title, message, delivery_status)
       VALUES (?, ?, ?, ?, ?, ?)`,
      [
        data.recipient_type,
        data.customer_id || null,
        data.event_type,
        data.title,
        data.message,
        data.delivery_status || 'sent'
      ]
    );
    const [rows] = await db.query('SELECT * FROM notifications WHERE id = ?', [result.insertId]);
    return rows[0];
  },

  async existsRecent({ customer_id, event_type, title, hours = 24 }) {
    const sinceDate = new Date(Date.now() - Number(hours) * 3600000);
    const [rows] = await db.query(
      `SELECT id FROM notifications
       WHERE customer_id = ?
         AND event_type = ?
         AND title = ?
         AND created_at >= ?
       LIMIT 1`,
      [customer_id, event_type, title, sinceDate]
    );
    return rows.length > 0;
  },

  async findAll({ recipient_type, is_read } = {}) {
    const conditions = [];
    const params = [];

    if (recipient_type) {
      conditions.push('n.recipient_type = ?');
      params.push(recipient_type);
    }
    if (is_read !== undefined) {
      conditions.push('n.is_read = ?');
      params.push(Boolean(is_read === 'true' || is_read === true));
    }

    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const [rows] = await db.query(
      `SELECT n.*, c.name AS customer_name, c.mobile_number
       FROM notifications n
       LEFT JOIN customers c ON n.customer_id = c.id
       ${whereClause}
       ORDER BY n.created_at DESC, n.id DESC`,
      params
    );
    return rows;
  },

  async markAsRead(id) {
    const [result] = await db.query('UPDATE notifications SET is_read = TRUE WHERE id = ?', [id]);
    return result.affectedRows > 0;
  },

  async markAllAsRead() {
    const [result] = await db.query('UPDATE notifications SET is_read = TRUE WHERE is_read = FALSE');
    return result.affectedRows;
  }
};

module.exports = NotificationModel;

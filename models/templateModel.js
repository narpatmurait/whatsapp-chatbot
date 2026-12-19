const db = require('../config/db');

const TemplateModel = {
  async findAll() {
    const [rows] = await db.query('SELECT * FROM whatsapp_templates ORDER BY id DESC');
    return rows;
  },

  async findById(id) {
    const [rows] = await db.query('SELECT * FROM whatsapp_templates WHERE id = ?', [id]);
    return rows[0] || null;
  },

  async findByName(name) {
    const [rows] = await db.query(
      'SELECT * FROM whatsapp_templates WHERE LOWER(template_name) = LOWER(?) LIMIT 1',
      [String(name || '').trim()]
    );
    return rows[0] || null;
  },

  async create(data) {
    const [result] = await db.query(
      `INSERT INTO whatsapp_templates (template_name, category, language, body, status)
       VALUES (?, ?, ?, ?, ?)`,
      [
        data.template_name,
        data.category || 'UTILITY',
        data.language || 'en_US',
        data.body,
        data.status || 'Approved'
      ]
    );
    return this.findById(result.insertId);
  },

  async update(id, data) {
    const existing = await this.findById(id);
    if (!existing) return null;

    await db.query(
      `UPDATE whatsapp_templates SET
        template_name = ?,
        category = ?,
        language = ?,
        body = ?,
        status = ?
       WHERE id = ?`,
      [
        data.template_name ?? existing.template_name,
        data.category ?? existing.category,
        data.language ?? existing.language,
        data.body ?? existing.body,
        data.status ?? existing.status,
        id
      ]
    );
    return this.findById(id);
  },

  async remove(id) {
    const [result] = await db.query('DELETE FROM whatsapp_templates WHERE id = ?', [id]);
    return result.affectedRows > 0;
  }
};

module.exports = TemplateModel;

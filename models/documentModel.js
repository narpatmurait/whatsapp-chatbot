const db = require('../config/db');

const DocumentModel = {
  async findAll({ customer_id, category, sub_type, status } = {}) {
    const conditions = [];
    const params = [];

    if (customer_id) {
      conditions.push('d.customer_id = ?');
      params.push(customer_id);
    }
    if (category) {
      conditions.push('d.category = ?');
      params.push(category);
    }
    if (sub_type) {
      conditions.push('d.sub_type = ?');
      params.push(sub_type);
    }
    if (status) {
      conditions.push('d.status = ?');
      params.push(status);
    }

    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const [rows] = await db.query(
      `SELECT d.*, c.name AS customer_name, c.mobile_number, c.customer_code
       FROM documents d
       JOIN customers c ON d.customer_id = c.id
       ${whereClause}
       ORDER BY d.upload_date DESC, d.id DESC`,
      params
    );
    return rows;
  },

  async findById(id) {
    const [rows] = await db.query(
      `SELECT d.*, c.name AS customer_name, c.mobile_number, c.customer_code
       FROM documents d
       JOIN customers c ON d.customer_id = c.id
       WHERE d.id = ?`,
      [id]
    );
    return rows[0] || null;
  },

  async findForCustomerSearch(customerId, { category, query } = {}) {
    const conditions = ['customer_id = ?', "status != 'Pending'"];
    const params = [customerId];

    if (category) {
      conditions.push('category = ?');
      params.push(category);
    }

    if (query) {
      conditions.push(
        "(LOWER(document_name) LIKE ? OR LOWER(COALESCE(sub_type, '')) LIKE ? OR LOWER(COALESCE(remarks, '')) LIKE ? OR LOWER(COALESCE(extracted_text, '')) LIKE ?)"
      );
      const term = `%${query.toLowerCase()}%`;
      params.push(term, term, term, term);
    }

    const [rows] = await db.query(
      `SELECT * FROM documents
       WHERE ${conditions.join(' AND ')}
       ORDER BY upload_date DESC, version DESC, id DESC`,
      params
    );
    return rows;
  },

  async findExpiringWithinDays(days = 7) {
    const cutoffDate = new Date(Date.now() + Number(days) * 86400000).toISOString().slice(0, 10);
    const [rows] = await db.query(
      `SELECT d.*, c.name AS customer_name, c.mobile_number, c.status AS customer_status
       FROM documents d
       JOIN customers c ON d.customer_id = c.id
       WHERE d.expiry_date IS NOT NULL
         AND d.expiry_date <= ?
         AND d.status != 'Pending'
         AND c.status = 'Active'
       ORDER BY d.expiry_date ASC`,
      [cutoffDate]
    );
    return rows;
  },

  async create(data) {
    const [result] = await db.query(
      `INSERT INTO documents
        (customer_id, document_name, category, sub_type, file_name, file_path, file_size,
         upload_date, expiry_date, version, remarks, extracted_text, uploaded_by, ai_index_status, indexed_at, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        data.customer_id,
        data.document_name,
        data.category || 'Others',
        data.sub_type || null,
        data.file_name,
        data.file_path,
        data.file_size || 0,
        data.upload_date || new Date().toISOString().slice(0, 10),
        data.expiry_date || null,
        data.version || '1.0',
        data.remarks || null,
        data.extracted_text || null,
        data.uploaded_by || 'Admin',
        data.ai_index_status || 'Indexed',
        data.indexed_at || new Date(),
        data.status || 'Available'
      ]
    );
    return this.findById(result.insertId);
  },

  async update(id, data) {
    const existing = await this.findById(id);
    if (!existing) return null;

    await db.query(
      `UPDATE documents SET
        document_name = ?,
        category = ?,
        sub_type = ?,
        expiry_date = ?,
        version = ?,
        remarks = ?,
        extracted_text = ?,
        ai_index_status = ?,
        indexed_at = ?,
        status = ?
       WHERE id = ?`,
      [
        data.document_name ?? existing.document_name,
        data.category ?? existing.category,
        data.sub_type ?? existing.sub_type,
        data.expiry_date !== undefined ? data.expiry_date : existing.expiry_date,
        data.version ?? existing.version,
        data.remarks !== undefined ? data.remarks : existing.remarks,
        data.extracted_text !== undefined ? data.extracted_text : existing.extracted_text,
        data.ai_index_status ?? existing.ai_index_status,
        data.indexed_at !== undefined ? data.indexed_at : existing.indexed_at,
        data.status ?? existing.status,
        id
      ]
    );
    return this.findById(id);
  },

  async remove(id) {
    const [result] = await db.query('DELETE FROM documents WHERE id = ?', [id]);
    return result.affectedRows > 0;
  }
};

module.exports = DocumentModel;

const db = require('../config/db');

const CustomerModel = {
  async findAll({ status, search } = {}) {
    const conditions = [];
    const params = [];

    if (status) {
      conditions.push('status = ?');
      params.push(status);
    }

    if (search) {
      conditions.push(
        "(LOWER(name) LIKE LOWER(?) OR LOWER(mobile_number) LIKE LOWER(?) OR LOWER(COALESCE(company_name, '')) LIKE LOWER(?) OR LOWER(customer_code) LIKE LOWER(?))"
      );
      const term = `%${search}%`;
      params.push(term, term, term, term);
    }

    const whereClause = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const [rows] = await db.query(
      `SELECT c.*,
        (SELECT COUNT(*) FROM documents d WHERE d.customer_id = c.id) AS total_documents,
        (SELECT COUNT(*) FROM documents d WHERE d.customer_id = c.id AND d.status = 'Pending') AS pending_documents,
        (SELECT COUNT(*) FROM documents d WHERE d.customer_id = c.id AND (d.status = 'Expired' OR (d.expiry_date IS NOT NULL AND d.expiry_date < CURRENT_DATE))) AS expired_documents,
        (SELECT COUNT(*) FROM services s WHERE s.status = 'Active') AS services_active,
        (SELECT d.file_name FROM documents d WHERE d.customer_id = c.id ORDER BY d.upload_date DESC, d.id DESC LIMIT 1) AS last_document_name
       FROM customers c ${whereClause} ORDER BY c.created_at DESC`,
      params
    );
    return rows;
  },

  async findById(id) {
    const [rows] = await db.query('SELECT * FROM customers WHERE id = ?', [id]);
    return rows[0] || null;
  },

  async findByMobile(mobileNumber) {
    const normalized = String(mobileNumber).replace(/[^0-9]/g, '');
    const [rows] = await db.query(
      "SELECT * FROM customers WHERE REPLACE(REPLACE(REPLACE(mobile_number, '+', ''), ' ', ''), '-', '') = ? OR mobile_number = ? LIMIT 1",
      [normalized, mobileNumber]
    );
    return rows[0] || null;
  },

  async create(data) {
    const customerCode = data.customer_code || `CUST-${Date.now().toString().slice(-6)}`;
    const [result] = await db.query(
      `INSERT INTO customers
        (customer_code, name, mobile_number, email, gst_number, pan_number, company_name, address, drive_folder_id, drive_folder_url, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        customerCode,
        data.name,
        data.mobile_number,
        data.email || null,
        data.gst_number || null,
        data.pan_number || null,
        data.company_name || null,
        data.address || null,
        data.drive_folder_id || null,
        data.drive_folder_url || null,
        data.status || 'Active'
      ]
    );
    return this.findById(result.insertId);
  },

  async update(id, data) {
    const existing = await this.findById(id);
    if (!existing) return null;

    await db.query(
      `UPDATE customers SET
        customer_code = ?,
        name = ?,
        mobile_number = ?,
        email = ?,
        gst_number = ?,
        pan_number = ?,
        company_name = ?,
        address = ?,
        drive_folder_id = ?,
        drive_folder_url = ?,
        status = ?
       WHERE id = ?`,
      [
        data.customer_code ?? existing.customer_code,
        data.name ?? existing.name,
        data.mobile_number ?? existing.mobile_number,
        data.email ?? existing.email,
        data.gst_number ?? existing.gst_number,
        data.pan_number ?? existing.pan_number,
        data.company_name ?? existing.company_name,
        data.address ?? existing.address,
        data.drive_folder_id !== undefined ? data.drive_folder_id : existing.drive_folder_id,
        data.drive_folder_url !== undefined ? data.drive_folder_url : existing.drive_folder_url,
        data.status ?? existing.status,
        id
      ]
    );
    return this.findById(id);
  },

  async touchDriveSync(id) {
    await db.query('UPDATE customers SET drive_last_synced_at = NOW() WHERE id = ?', [id]);
  },

  async remove(id) {
    const [result] = await db.query('DELETE FROM customers WHERE id = ?', [id]);
    return result.affectedRows > 0;
  },

  async touchLastChat(id) {
    await db.query('UPDATE customers SET last_chat_at = NOW() WHERE id = ?', [id]);
  },

  async touchLastDownload(id) {
    await db.query('UPDATE customers SET last_document_download_at = NOW() WHERE id = ?', [id]);
  },

  async getDashboard(id) {
    const customer = await this.findById(id);
    if (!customer) return null;

    const [[docStats]] = await db.query(
      `SELECT
        COUNT(*) AS total_documents,
        SUM(CASE WHEN status = 'Pending' THEN 1 ELSE 0 END) AS pending_documents,
        SUM(CASE WHEN status = 'Expired' OR (expiry_date IS NOT NULL AND expiry_date < CURRENT_DATE) THEN 1 ELSE 0 END) AS expired_documents
       FROM documents
       WHERE customer_id = ?`,
      [id]
    );

    const [[serviceStats]] = await db.query(
      `SELECT COUNT(*) AS services_active FROM services WHERE status = 'Active'`
    );

    return {
      customer_id: customer.id,
      customer_code: customer.customer_code,
      name: customer.name,
      status: customer.status,
      total_documents: Number(docStats.total_documents || 0),
      pending_documents: Number(docStats.pending_documents || 0),
      expired_documents: Number(docStats.expired_documents || 0),
      services_active: Number(serviceStats.services_active || 0),
      last_chat_date: customer.last_chat_at,
      last_document_download: customer.last_document_download_at
    };
  }
};

module.exports = CustomerModel;
